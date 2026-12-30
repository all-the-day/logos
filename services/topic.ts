/**
 * 主题背经服务：目录、批次队列与补卡。
 *
 * 复用共享 Card/FSRS 与学习动线：主题只引用现有 Verse，不复制经文；
 * 背诵评分仍走 /api/card，首次离开 new 态照常写 introducedAt。
 */
import * as topicDb from "@/db/topic";
import * as cardDb from "@/db/card";
import { ensureCardsForVerses } from "@/services/plan";
import { toTask } from "@/services/learn";
import { formatVerseRanges } from "@/lib/topic";
import type { TaskData } from "@/types";

/** 目录页的主题摘要（含已学数与按章连续的经节区间） */
export interface TopicCatalogItem {
  slug: string;
  name: string;
  summary: string;
  series: string;
  verseCount: number;
  /** 已学节数：该主题关联 Card 中 state != new 的数量 */
  learnedCount: number;
  /** 经节引用区间，如「罗马书 1:16-17，1:15」 */
  verseRange: string;
}

export interface TopicCatalogGroup {
  series: string;
  topics: TopicCatalogItem[];
}

export interface TopicDetail {
  slug: string;
  name: string;
  summary: string;
  series: string;
  verseCount: number;
  learnedCount: number;
  verses: Array<{
    position: number;
    reference: string;
    state: "new" | "learning" | "mastered";
  }>;
}

export type TopicError = { ok: false; status: number; error: string };
export type TopicOk<T> = { ok: true } & T;

/** 主题详情页（含逐节状态） */
export async function getTopicDetail(userId: number, slug: string) {
  const header = await topicDb.getTopicHeaderBySlug(slug);
  if (!header) return null;
  const verses = await topicDb.getTopicVerseDetails(slug);
  const cards = await topicDb.getUserCardsByVerseIds(
    userId,
    verses.map((v) => v.verseId)
  );
  const stateByVerse = new Map(cards.map((c) => [c.verseId, c.state]));
  const detail: TopicDetail = {
    slug: header.slug,
    name: header.name,
    summary: header.summary,
    series: header.series,
    verseCount: verses.length,
    learnedCount: verses.filter((v) => {
      const s = stateByVerse.get(v.verseId);
      return s !== undefined && s !== "new";
    }).length,
    verses: verses.map((v) => ({
      position: v.position,
      reference: `${v.bookName} ${v.chapter}:${v.verse}`,
      state: toDisplayState(stateByVerse.get(v.verseId)),
    })),
  };
  return detail;
}

function toDisplayState(state: string | undefined): "new" | "learning" | "mastered" {
  if (!state || state === "new") return "new";
  if (state === "review") return "mastered";
  return "learning";
}

/** 目录页分组（按系列聚合）：每个主题附已学数（固定 2 次查询，无 N+1） */
export async function getTopicCatalog(userId: number): Promise<TopicCatalogGroup[]> {
  const rows = await topicDb.getAllTopicsWithVerses();
  if (rows.length === 0) return [];

  const allVerseIds = new Set<number>();
  for (const row of rows) {
    for (const v of row.verses) allVerseIds.add(v.verseId);
  }
  const cards = await topicDb.getUserCardsByVerseIds(userId, [...allVerseIds]);
  const learnedSet = new Set(cards.filter((c) => c.state !== "new").map((c) => c.verseId));

  const groups = new Map<string, TopicCatalogItem[]>();
  for (const row of rows) {
    const details = row.verses.map((tv) => ({
      verseId: tv.verseId,
      bookName: tv.verse.book.name,
      chapter: tv.verse.chapter,
      verse: tv.verse.verse,
    }));
    // 全部经节同一书卷时才合并显示书名，否则逐段标书名
    const bookNames = new Set(details.map((d) => d.bookName));
    const rangeLabel =
      details.length > 0 && bookNames.size === 1
        ? formatVerseRanges(details[0].bookName, details)
        : details
            .reduce<string[]>((acc, d) => {
              acc.push(`${d.bookName} ${d.chapter}:${d.verse}`);
              return acc;
            }, [])
            .filter((ref, i, arr) => ref !== arr[i - 1])
            .join("，");

    const item: TopicCatalogItem = {
      slug: row.slug,
      name: row.name,
      summary: row.summary,
      series: row.series,
      verseCount: details.length,
      learnedCount: details.filter((d) => learnedSet.has(d.verseId)).length,
      verseRange: rangeLabel,
    };
    const list = groups.get(row.series) ?? [];
    list.push(item);
    groups.set(row.series, list);
  }

  return [...groups.entries()].map(([series, topics]) => ({ series, topics }));
}

/** 开始主题背经：为主题内所有经节补建缺失卡片（幂等）。写操作，经 API Route 调用 */
export async function startTopic(userId: number, slug: string) {
  const topic = await topicDb.getTopicBySlug(slug);
  if (!topic) return { ok: false as const, status: 404, error: "没有找到该主题" };

  const verses = await topicDb.getTopicVerseDetails(slug);
  if (verses.length === 0) {
    return { ok: false as const, status: 404, error: "该主题没有经节" };
  }

  const created = await ensureCardsForVerses(
    userId,
    verses.map((v) => v.verseId)
  );
  return { ok: true as const, count: verses.length, created };
}

/**
 * 读取一次主题背经队列（只读）：按主题编排顺序（TopicVerse.position）返回任务，
 * 单节精背。卡片缺失（清空数据后打开旧链接）时返回 409。
 */
export async function getTopicTasks(
  userId: number,
  slug: string
): Promise<TopicOk<{ tasks: TaskData[]; topic: { slug: string; name: string } }> | TopicError> {
  const topic = await topicDb.getTopicBySlug(slug);
  if (!topic) return { ok: false, status: 404, error: "没有找到该主题" };

  const details = await topicDb.getTopicVerseDetails(slug);
  if (details.length === 0) {
    return { ok: false, status: 404, error: "该主题没有经节" };
  }

  const cards = await cardDb.getCardsForVerses(
    userId,
    details.map((d) => d.verseId)
  );
  const byVerseId = new Map(cards.map((c) => [c.verseId, c]));

  // 按主题编排顺序取卡片；缺卡说明数据变化，返回 409 交页面处理
  const missing = details.filter((d) => !byVerseId.has(d.verseId));
  if (missing.length > 0) {
    return { ok: false, status: 409, error: "主题数据已变化，请重新开始" };
  }

  const tasks = details.map((d) => toTask(byVerseId.get(d.verseId)!));
  return { ok: true, tasks, topic: { slug: topic.slug, name: topic.name } };
}
