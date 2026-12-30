import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { INITIAL_STABILITY, INITIAL_DIFFICULTY } from "@/lib/fsrs";
import { startOfLocalDay } from "@/lib/date";

export async function getCardById(cardId: number, userId: number) {
  return prisma.card.findFirst({ where: { id: cardId, userId } });
}

/** 事务内按 ID 批量读取用户卡片（评分原子路径用；不存在的归属外卡片不会返回） */
export async function getCardsByIds(
  tx: Prisma.TransactionClient,
  userId: number,
  cardIds: number[]
) {
  if (cardIds.length === 0) return [];
  return tx.card.findMany({
    where: { userId, id: { in: cardIds } },
  });
}

export async function getCardsForVerse(verseId: number, userId: number) {
  return prisma.card.findMany({
    where: { verseId, userId },
    orderBy: { id: "asc" },
  });
}

export async function getDueCards(userId: number, limit?: number) {
  return prisma.card.findMany({
    where: { userId, state: { not: "new" }, due: { lte: new Date() } },
    orderBy: [{ stability: "asc" }, { due: "asc" }],
    take: limit ?? 30, // 单次复习上限，防止整本书全量加载
    include: { verse: true },
  });
}

export async function getTodayReviewedCount(userId: number) {
  // 用本地时间零点（勿用 UTC），参考 lib/date.ts 风格
  const startOfDay = startOfLocalDay();
  return prisma.card.count({
    where: {
      userId,
      lastReview: { gte: startOfDay },
    },
  });
}

/**
 * 今日首次引入（离开 new 态）的新卡数——用于"新卡进度 X/每日 M 节"。
 * 传入 bookId 时只统计该计划书卷（与配额口径一致），否则跨全部书卷。
 */
export async function getTodayNewCount(userId: number, bookId?: number) {
  const startOfDay = startOfLocalDay();
  return prisma.card.count({
    where: {
      userId,
      introducedAt: { gte: startOfDay },
      ...(bookId ? { verse: { bookId } } : {}),
    },
  });
}

export async function getCardProgress(bookId: number, userId: number) {
  const cards = await prisma.card.findMany({
    where: { userId, verse: { bookId } },
  });
  const mastered = cards.filter(
    (c) => c.state === "review" && c.stability >= 21
  ).length;
  const learning = cards.filter(
    (c) => c.state !== "new" && c.stability < 21
  ).length;
  const newCards = cards.filter((c) => c.state === "new").length;
  return { total: cards.length, mastered, learning, new: newCards };
}

export async function updateCard(
  cardId: number,
  userId: number,
  data: {
    stability?: number;
    difficulty?: number;
    reps?: number;
    lapses?: number;
    state?: string;
    lastReview?: Date | null;
    due?: Date;
    introducedAt?: Date;
  }
) {
  return prisma.card.updateMany({ where: { id: cardId, userId }, data }).then(
    // 读回按 id + userId 双重过滤，避免越权返回他人卡片
    (r) => (r.count > 0 ? prisma.card.findFirst({ where: { id: cardId, userId } }) : null)
  );
}

/**
 * 事务内按卡片 ID 与归属更新评分字段（只允许指定用户自己的卡）。
 * 返回 null 表示该卡不存在或不属于该用户。
 */
export async function updateCardInTx(
  tx: Prisma.TransactionClient,
  cardId: number,
  userId: number,
  data: {
    stability?: number;
    difficulty?: number;
    reps?: number;
    lapses?: number;
    state?: string;
    lastReview?: Date | null;
    due?: Date;
    introducedAt?: Date;
  }
) {
  const result = await tx.card.updateMany({ where: { id: cardId, userId }, data });
  if (result.count === 0) return null;
  return tx.card.findFirst({ where: { id: cardId, userId } });
}

/**
 * 在单个 Prisma 事务内执行一组卡片的读取/计算/写入回调。
 * 任一写入失败时整个事务回滚，不会留下半组评分。
 */
export function runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) {
  return prisma.$transaction(fn);
}

export async function createCard(userId: number, verseId: number, tx?: Prisma.TransactionClient) {
  const client = tx ?? prisma;
  return client.card.create({
    data: {
      userId,
      verseId,
      stability: INITIAL_STABILITY,
      difficulty: INITIAL_DIFFICULTY,
    },
  });
}

export async function createCardFromBackup(
  userId: number,
  data: {
    verseId: number;
    stability?: number;
    difficulty?: number;
    elapsedDays?: number;
    scheduledDays?: number;
    reps?: number;
    lapses?: number;
    state?: string;
    lastReview?: Date | null;
    due?: Date;
    introducedAt?: Date | null;
  },
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  return client.card.create({
    data: {
      userId,
      verseId: data.verseId,
      stability: data.stability ?? INITIAL_STABILITY,
      difficulty: data.difficulty ?? INITIAL_DIFFICULTY,
      elapsedDays: data.elapsedDays ?? 0,
      scheduledDays: data.scheduledDays ?? 0,
      reps: data.reps ?? 0,
      lapses: data.lapses ?? 0,
      state: data.state ?? "new",
      lastReview: data.lastReview ?? null,
      due: data.due ?? new Date(),
      introducedAt: data.introducedAt ?? null,
    },
  });
}

export async function createCards(
  userId: number,
  verseIds: number[],
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  return client.card.createMany({
    data: verseIds.map((verseId) => ({
      userId,
      verseId,
      stability: INITIAL_STABILITY,
      difficulty: INITIAL_DIFFICULTY,
    })),
  });
}

/** 返回用户已拥有的卡片 verseId 集合（用于幂等建卡） */
export async function getExistingCardVerseIds(
  userId: number,
  verseIds: number[],
  tx?: Prisma.TransactionClient
): Promise<Set<number>> {
  if (verseIds.length === 0) return new Set();
  const client = tx ?? prisma;
  const rows = await client.card.findMany({
    where: { userId, verseId: { in: verseIds } },
    select: { verseId: true },
  });
  return new Set(rows.map((r) => r.verseId));
}

/** 批量取用户在某组经文上的卡片（自由练习用；含 verse + book 以便构造学习任务） */
export async function getCardsForVerses(userId: number, verseIds: number[]) {
  if (verseIds.length === 0) return [];
  return prisma.card.findMany({
    where: { userId, verseId: { in: verseIds } },
    include: { verse: { include: { book: true } } },
    orderBy: [{ verse: { chapter: "asc" } }, { verse: { verse: "asc" } }],
  });
}

export async function getAllCards(userId: number) {
  return prisma.card.findMany({
    where: { userId },
    include: { verse: { select: { bookId: true, chapter: true, verse: true } } },
    orderBy: { id: "asc" },
  });
}

export async function deleteAllCards(userId: number, tx?: Prisma.TransactionClient) {
  const client = tx ?? prisma;
  return client.card.deleteMany({ where: { userId } });
}
