/**
 * 主题系列导入器：把 content/topics/*.json（人工审校后的经节清单）
 * 整表重建到 prisma/dev.db 的 Topic / TopicVerse 两张静态表。
 *
 * 与导入经文/纲目一样采用「整表重建」而不是增量 upsert：
 * 清单是静态数据，重跑即让库内数据与文件一致，不会残留旧解析结果。
 *
 * 与背纲目不同：主题必须引用真实经文（Verse），缺书卷时先按需导入，
 * 引用不存在的经节/篇首标题（verse = 0）直接报错，不静默丢条目。
 * 本模块只做静态目录重建，不触碰任何用户数据（Card/Plan 等）。
 */
import { readdir, readFile } from "fs/promises";
import { resolve, join } from "path";
import { prisma } from "./prisma";
import type { Prisma } from "@prisma/client";
import { importBookIfNeeded } from "./import-book";
import {
  expandVerseRefs,
  parseTopicFile,
  type TopicFile,
  type TopicSource,
} from "./topic";

export const TOPICS_DIR = resolve(process.cwd(), "content", "topics");

export interface TopicSyncResult {
  series: number;
  topics: number;
  verses: number;
}

export interface TopicFileLoadResult {
  files: Array<{ file: string; data: TopicFile }>;
  errors: string[];
}

/** 读取 content/topics 下全部 JSON 并解析；任何文件非法都收集到 errors 由调用方决定是否继续 */
export async function loadTopicFiles(dir = TOPICS_DIR): Promise<TopicFileLoadResult> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  const out: TopicFileLoadResult = { files: [], errors: [] };
  for (const file of files) {
    try {
      const raw = JSON.parse(await readFile(join(dir, file), "utf-8"));
      out.files.push({ file, data: parseTopicFile(raw, file) });
    } catch (e) {
      out.errors.push(`${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}

/**
 * 校验主题经节引用：全部必须存在于 Verse（bookId/chapter/verse），
 * 篇首标题（verse = 0）不参与背诵、引用到它视为错误。
 * 返回展开后的经节（带 verseId），供写库使用。
 */
async function resolveTopicVerses(
  topic: TopicSource,
  fileLabel: string,
  client: Prisma.TransactionClient
) {
  const expanded = expandVerseRefs(topic.verses);
  const resolved: Array<{ verseId: number; position: number }> = [];
  for (const [index, ref] of expanded.entries()) {
    if (ref.verse < 1) {
      throw new Error(
        `${fileLabel} 主题 ${topic.slug}: 引用到篇首标题（${ref.bookId}:${ref.chapter}:${ref.verse}），不得参与背诵`
      );
    }
    const verse = await client.verse.findFirst({
      where: { bookId: ref.bookId, chapter: ref.chapter, verse: ref.verse },
      select: { id: true },
    });
    if (!verse) {
      throw new Error(
        `${fileLabel} 主题 ${topic.slug}: 经节不存在（${ref.bookId}:${ref.chapter}:${ref.verse}）`
      );
    }
    resolved.push({ verseId: verse.id, position: index + 1 });
  }
  return resolved;
}

/**
 * 全量重建主题目录。返回写入的系列数、主题数与经节数。
 * 任一文件/引用非法，或目录为空时抛错并保持现有数据不变（不先删后建）。
 */
export async function syncAllTopics(dir: string = TOPICS_DIR): Promise<TopicSyncResult> {
  const { files, errors } = await loadTopicFiles(dir);
  if (files.length === 0) {
    throw new Error(
      errors.length > 0
        ? `主题内容文件全部无效：\n${errors.join("\n")}`
        : `content/topics 下没有内容文件，已中止同步（未改动现有主题）`
    );
  }
  if (errors.length > 0) {
    throw new Error(`主题内容文件无效，已中止同步：\n${errors.join("\n")}`);
  }

  // 跨文件 slug 预检（纯字符串，无需进事务）
  const allSlugs = new Set<string>();
  for (const { data } of files) {
    for (const topic of data.topics) {
      if (allSlugs.has(topic.slug)) {
        throw new Error(`主题 slug 跨文件重复：${topic.slug}`);
      }
      allSlugs.add(topic.slug);
    }
  }

  const bookIds = new Set<number>();
  for (const { data } of files) {
    for (const topic of data.topics) {
      for (const ref of topic.verses) bookIds.add(ref.bookId);
    }
  }

  // 按需导入缺失书卷、校验经节引用、整表重建全部放进同一个事务：
  // 任一引用不存在或引用到 verse = 0 时抛错，事务整体回滚（含刚导入的书卷与原有主题目录）。
  const { topicsCount, versesCount, seriesCount } = await prisma.$transaction(async (tx) => {
    for (const bookId of [...bookIds].sort((a, b) => a - b)) {
      await importBookIfNeeded(bookId, tx);
    }

    const prepared: Array<{
      source: TopicSource;
      series: string;
      file: string;
      verses: Array<{ verseId: number; position: number }>;
    }> = [];
    for (const { file, data } of files) {
      for (const topic of data.topics) {
        const verses = await resolveTopicVerses(topic, file, tx);
        prepared.push({ source: topic, series: data.series, file, verses });
      }
    }

    // 整表重建：先删后建，在一个事务里完成，任何失败整体回滚
    await tx.topicVerse.deleteMany({});
    await tx.topic.deleteMany({});
    for (const p of prepared) {
      const topic = await tx.topic.create({
        data: {
          slug: p.source.slug,
          series: p.series,
          name: p.source.name,
          summary: p.source.summary,
          position: p.source.position,
        },
      });
      await tx.topicVerse.createMany({
        data: p.verses.map((v) => ({
          topicId: topic.id,
          verseId: v.verseId,
          position: v.position,
        })),
      });
    }

    return {
      topicsCount: prepared.length,
      versesCount: prepared.reduce((n, p) => n + p.verses.length, 0),
      seriesCount: new Set(files.map((f) => f.data.series)).size,
    };
  });

  return { series: seriesCount, topics: topicsCount, verses: versesCount };
}
