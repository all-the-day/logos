/**
 * 从 data/bible.db 同步恢复本纲目到 prisma/dev.db 的 Outline 表。
 *
 * 纲目是静态参考数据（不是用户数据），所以采用「整表重建」而不是增量 upsert：
 * 解析规则改进后重跑 `npm run db:seed` 就能让库里数据跟上，不会残留旧解析结果。
 *
 * 与经文导入的关键区别：纲目覆盖全 66 卷，且不依赖 Book/Verse 是否已导入
 * （背纲目不需要经文正文），因此 Outline 表刻意不与 Book 建外键。
 */
import { resolve } from "path";
import { prisma } from "./prisma";
import type { Prisma } from "@prisma/client";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

const BIBLE_DB = resolve(process.cwd(), "data/bible.db");

export interface OutlineSyncResult {
  books: number;
  rows: number;
}

interface SourceRow {
  book_index: number;
  chapter: number;
  section: number;
  level: number;
  outline: string;
}

const isChinese = (s: string) => /[\u4e00-\u9fff]/.test(s);

/**
 * 全量重建纲目表。返回写入的书卷数与条目数。
 *
 * 源库文件不存在或读不到行时抛错并保持现有数据不变——宁可失败也不清空，
 * 避免在缺少 data/bible.db 的环境里把纲目抹成空表。
 */
export async function syncAllOutlines(): Promise<OutlineSyncResult> {
  const bible = new DatabaseSync(BIBLE_DB, { readonly: true });

  let rows: SourceRow[];
  let names: { book_index: number; name: string }[];
  try {
    // level 与 _id 一起作为排序键：同一 (chapter, section) 下父条目先于子条目，
    // _id 兜底同一层级内的先后，seq 即卷内文档顺序。
    rows = bible
      .prepare(
        "SELECT book_index, chapter, section, level, outline FROM outline WHERE flag = 0 " +
          "ORDER BY book_index, chapter, section, level, _id"
      )
      .all() as SourceRow[];
    names = bible
      .prepare("SELECT book_index, name FROM book_name ORDER BY book_index")
      .all() as { book_index: number; name: string }[];
  } finally {
    bible.close();
  }

  if (rows.length === 0) {
    throw new Error("源库 outline 表没有数据，已中止同步（未改动现有纲目）");
  }

  // book_name 每卷有中英文两行，只取中文名
  const nameMap = new Map<number, string>();
  for (const n of names) {
    if (isChinese(n.name) && !nameMap.has(n.book_index)) nameMap.set(n.book_index, n.name);
  }

  const byBook = new Map<number, SourceRow[]>();
  for (const row of rows) {
    if (!byBook.has(row.book_index)) byBook.set(row.book_index, []);
    byBook.get(row.book_index)!.push(row);
  }

  let written = 0;
  for (const [bookId, bookRows] of byBook) {
    const bookName = nameMap.get(bookId);
    if (!bookName) {
      // 没有中文书名的自增整数索引不是正典书卷（源库另有 0 号等辅助行），跳过
      continue;
    }

    const data: Prisma.OutlineCreateManyInput[] = bookRows.map((row, index) => ({
      bookId,
      bookName,
      chapter: row.chapter,
      section: row.section,
      level: row.level,
      seq: index + 1,
      content: row.outline,
    }));

    await prisma.$transaction([
      prisma.outline.deleteMany({ where: { bookId } }),
      prisma.outline.createMany({ data }),
    ]);
    written += data.length;
  }

  return { books: byBook.size, rows: written };
}
