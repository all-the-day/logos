/**
 * 按需从 data/bible.db 导入书卷到 prisma/dev.db
 * 用于创建计划时的增量导入
 */
import { prisma } from "./prisma";
import type { Prisma } from "@prisma/client";
import { resolve } from "path";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

const BIBLE_DB = resolve(process.cwd(), "data/bible.db");

// 缓存 bible.db 连接（进程生命周期内复用）
let bibleDb: InstanceType<typeof DatabaseSync> | null = null;

function getBibleDb() {
  if (!bibleDb) bibleDb = new DatabaseSync(BIBLE_DB, { readonly: true });
  return bibleDb;
}

const isChinese = (s: string) => /[\u4e00-\u9fff]/.test(s);

// ── 获取全本 66 卷列表 ────────────────────────────
export interface BookListItem {
  id: number;
  name: string;
  chapters: number;
  imported: boolean; // 是否已在本地 DB 中
}

export function getAllBookList(): BookListItem[] {
  const bible = getBibleDb();
  // book_name 表每个 index 有中英文两行，过滤只取中文名
  const rows = bible.prepare(
    "SELECT book_index, name FROM book_name ORDER BY book_index"
  ).all() as { book_index: number; name: string }[];

  const seen = new Set<number>();

  return rows
    .filter((r) => isChinese(r.name) && !seen.has(r.book_index) && seen.add(r.book_index))
    .map((r) => {
      const chapters = bible.prepare(
        "SELECT COUNT(DISTINCT chapter) AS c FROM content WHERE book_index = ? AND flag = 0"
      ).get(r.book_index) as { c: number };
      return { id: r.book_index, name: r.name, chapters: chapters.c, imported: false };
    });
}

// ── 检查书卷是否已导入 ────────────────────────────
export async function isBookImported(bookIndex: number): Promise<boolean> {
  const count = await prisma.book.count({ where: { id: bookIndex } });
  return count > 0;
}

// ── 按需导入单个书卷 ──────────────────────────────
/**
 * 按需导入书卷；传入 tx 时并入外层事务（例如主题目录同步：
 * 书卷导入 + 引用校验 + 主题重建同一事务，任一引用非法整体回滚）。
 */
export async function importBookIfNeeded(
  bookIndex: number,
  outerTx?: Prisma.TransactionClient
): Promise<boolean> {
  const client = outerTx ?? prisma;
  const exists = await client.book.count({ where: { id: bookIndex } });
  if (exists > 0) return false; // 已存在，跳过

  const run = async (tx: Prisma.TransactionClient): Promise<boolean> => {
    return importBookRows(tx, bookIndex);
  };

  if (outerTx) return run(outerTx);
  return prisma.$transaction((tx) => run(tx));
}

async function importBookRows(
  prisma: Prisma.TransactionClient,
  bookIndex: number
): Promise<boolean> {

  const bible = getBibleDb();

  // 书卷名称（只取中文行）
  const bookRows = bible.prepare(
    "SELECT name FROM book_name WHERE book_index = ? ORDER BY book_index"
  ).all(bookIndex) as { name: string }[];

  const bookName = bookRows.find((r) => isChinese(r.name))?.name;
  if (!bookName) throw new Error(`书卷索引 ${bookIndex} 不存在`);

  // 经文
  const verses = bible.prepare(
    "SELECT chapter, section, content FROM content WHERE book_index = ? AND flag = 0 ORDER BY chapter, section"
  ).all(bookIndex) as { chapter: number; section: number; content: string }[];

  if (verses.length === 0) throw new Error(`书卷 ${bookName} 无正文数据`);

  // id 公式 bookIndex*100000 + chapter*1000 + section 要求 chapter<1000 且 section<1000
  const MAX = verses.reduce((m, v) => Math.max(m, v.chapter, v.section), 0);
  if (MAX >= 1000) throw new Error(`书卷 ${bookName} 章节/节数超限（≥1000）`);

  const chapterSet = new Set<number>();
  for (const v of verses) chapterSet.add(v.chapter);

  console.log(`Importing ${bookName} (${verses.length} verses, ${chapterSet.size} chapters)...`);

  // ── 注解数据 ──
  const outlines = bible.prepare(
    "SELECT chapter, section, level, outline FROM outline WHERE book_index = ? AND flag = 0 ORDER BY chapter, section, level"
  ).all(bookIndex) as { chapter: number; section: number; level: number; outline: string }[];

  const outlineMap = new Map<string, { level: number; content: string }[]>();
  for (const o of outlines) {
    const key = `${o.chapter}:${o.section}`;
    if (!outlineMap.has(key)) outlineMap.set(key, []);
    outlineMap.get(key)!.push({ level: o.level, content: o.outline });
  }

  const footnotes = bible.prepare(
    "SELECT chapter, section, seq, note FROM footnote WHERE book_index = ? AND flag = 0 ORDER BY chapter, section, seq"
  ).all(bookIndex) as { chapter: number; section: number; seq: number; note: string }[];

  const footnoteMap = new Map<string, { seq: number; content: string }[]>();
  for (const f of footnotes) {
    const key = `${f.chapter}:${f.section}`;
    if (!footnoteMap.has(key)) footnoteMap.set(key, []);
    footnoteMap.get(key)!.push({ seq: f.seq, content: f.note });
  }

  const beads = bible.prepare(
    "SELECT chapter, section, seq, bead FROM bead WHERE book_index = ? AND flag = 0 ORDER BY chapter, section, seq"
  ).all(bookIndex) as { chapter: number; section: number; seq: string; bead: string }[];

  const beadMap = new Map<string, { ref: string; content: string }[]>();
  for (const b of beads) {
    const key = `${b.chapter}:${b.section}`;
    if (!beadMap.has(key)) beadMap.set(key, []);
    beadMap.get(key)!.push({ ref: b.seq, content: b.bead });
  }

  // 收集注解
  const annotationKeys = new Set([
    ...outlineMap.keys(), ...footnoteMap.keys(), ...beadMap.keys(),
  ]);
  const annotations: { verseId: number; outline: string | null; footnote: string | null; crossref: string | null }[] = [];
  for (const key of annotationKeys) {
    const [ch, sec] = key.split(":").map(Number);
    const verseId = bookIndex * 100000 + ch * 1000 + sec;
    const outlineJson = outlineMap.get(key)?.length ? JSON.stringify(outlineMap.get(key)) : null;
    const footnoteJson = footnoteMap.get(key)?.length ? JSON.stringify(footnoteMap.get(key)) : null;
    const beadJson = beadMap.get(key)?.length ? JSON.stringify(beadMap.get(key)) : null;
    if (outlineJson || footnoteJson || beadJson) {
      annotations.push({ verseId, outline: outlineJson, footnote: footnoteJson, crossref: beadJson });
    }
  }

  // Book + Verses + Annotations 在同一事务内写入（由外层 importBookIfNeeded 的 $transaction 或调用方外层事务提供）
  await prisma.book.create({
    data: { id: bookIndex, name: bookName, chapters: chapterSet.size },
  });

  await prisma.verse.createMany({
    data: verses.map((v) => ({
      id: bookIndex * 100000 + v.chapter * 1000 + v.section,
      bookId: bookIndex,
      chapter: v.chapter,
      verse: v.section,
      content: v.content,
    })),
  });

  if (annotations.length > 0) {
    await prisma.annotation.createMany({ data: annotations });
  }

  console.log(`  ${verses.length} verses, ${annotations.length} annotated`);
  return true;
}
