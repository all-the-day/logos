import { prisma } from "@/lib/prisma";

/** 某主题的经节（按主题编排顺序），带经文正文与书卷名 */
export interface TopicVerseDetail {
  position: number;
  verseId: number;
  bookId: number;
  bookName: string;
  chapter: number;
  verse: number;
  content: string;
}

/** 一次查询全部主题及其有序经节（含书卷名），用于目录页避免逐主题 N+1 查询 */
export async function getAllTopicsWithVerses() {
  return prisma.topic.findMany({
    orderBy: [{ series: "asc" }, { position: "asc" }, { id: "asc" }],
    include: {
      verses: {
        orderBy: { position: "asc" },
        include: { verse: { include: { book: true } } },
      },
    },
  });
}

export async function getTopicBySlug(slug: string) {
  return prisma.topic.findUnique({
    where: { slug },
    include: {
      verses: {
        orderBy: { position: "asc" },
        include: { verse: { include: { book: true } } },
      },
    },
  });
}

/** 主题头部（不含经节），目录/详情页共用 */
export async function getTopicHeaderBySlug(slug: string) {
  return prisma.topic.findUnique({
    where: { slug },
    select: { slug: true, name: true, summary: true, series: true, position: true },
  });
}

/**
 * 某主题的经节列表（按主题编排顺序，不按章节重排）。
 * 返回的 verseId 顺序即背诵顺序。
 */
export async function getTopicVerseDetails(slug: string): Promise<TopicVerseDetail[]> {
  const topic = await getTopicBySlug(slug);
  if (!topic) return [];
  return topic.verses.map((tv) => ({
    position: tv.position,
    verseId: tv.verseId,
    bookId: tv.verse.bookId,
    bookName: tv.verse.book.name,
    chapter: tv.verse.chapter,
    verse: tv.verse.verse,
    content: tv.verse.content,
  }));
}

/** 用户的卡片按 verseId 映射（用于目录页显示主题已学数） */
export async function getUserCardsByVerseIds(userId: number, verseIds: number[]) {
  if (verseIds.length === 0) return [];
  return prisma.card.findMany({
    where: { userId, verseId: { in: verseIds } },
    select: { verseId: true, state: true },
  });
}
