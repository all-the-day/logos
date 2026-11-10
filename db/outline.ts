import { prisma } from "@/lib/prisma";

/** 某卷某一层的条目数 */
export interface OutlineLevelCount {
  level: number;
  count: number;
}

/** 纲目书卷：书卷 + 卷内各层条目数（档位由纯函数在 service 层推导） */
export interface OutlineBookRow {
  bookId: number;
  bookName: string;
  levels: OutlineLevelCount[];
}

/** 全部纲目书卷及各自的层级分布（一次聚合查询搞定目录页） */
export async function getOutlineCatalog(): Promise<OutlineBookRow[]> {
  const groups = await prisma.outline.groupBy({
    by: ["bookId", "bookName", "level"],
    _count: { _all: true },
  });

  const byBook = new Map<number, OutlineBookRow>();
  for (const g of groups) {
    const entry = byBook.get(g.bookId) ?? {
      bookId: g.bookId,
      bookName: g.bookName,
      levels: [],
    };
    entry.levels.push({ level: g.level, count: g._count._all });
    byBook.set(g.bookId, entry);
  }

  return [...byBook.values()]
    .map((b) => ({ ...b, levels: b.levels.sort((x, y) => x.level - y.level) }))
    .sort((a, b) => a.bookId - b.bookId);
}

/** 某卷全部纲目条目，按卷内文档顺序 */
export async function getOutlineRowsByBook(bookId: number) {
  return prisma.outline.findMany({
    where: { bookId },
    orderBy: { seq: "asc" },
  });
}

export async function getOutlineBookName(bookId: number): Promise<string | null> {
  const row = await prisma.outline.findFirst({
    where: { bookId },
    select: { bookName: true },
  });
  return row?.bookName ?? null;
}
