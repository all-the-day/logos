import * as cardDb from "@/db/card";
import { updateCard, type FsrsCard, type Rating } from "@/lib/fsrs";

type CardRecord = Awaited<ReturnType<typeof cardDb.getCardById>>;

type RatingUpdateData = Parameters<typeof cardDb.updateCard>[2];

interface RatedUpdate {
  cardId: number;
  data: RatingUpdateData;
  /** 用于计算 nextInterval 的更新后到期时间 */
  due: Date;
}

/**
 * 评分业务规则（单节与连背批量共用）：
 * 读取卡片 → FSRS 更新 → 首次离开 new 态写入 introducedAt（重学不再覆盖）。
 */
function buildRatingUpdate(existing: NonNullable<CardRecord>, rating: Rating): RatedUpdate {
  const fsrsCard: FsrsCard = {
    id: existing.id,
    verseId: existing.verseId,
    stability: existing.stability,
    difficulty: existing.difficulty,
    reps: existing.reps,
    lapses: existing.lapses,
    state: existing.state as FsrsCard["state"],
    lastReview: existing.lastReview,
    due: existing.due,
  };

  const updated = updateCard(fsrsCard, rating);

  const wasNew = existing.state === "new";
  // 首次离开 new 态时写入 introducedAt（updateCard 会把 lastReview 置为 now）
  const introducedAt =
    wasNew && updated.state !== "new" ? updated.lastReview ?? new Date() : undefined;

  return {
    cardId: existing.id,
    due: updated.due,
    data: {
      stability: updated.stability,
      difficulty: updated.difficulty,
      reps: updated.reps,
      lapses: updated.lapses,
      state: updated.state,
      lastReview: updated.lastReview,
      due: updated.due,
      ...(introducedAt ? { introducedAt } : {}),
    },
  };
}

function toNextInterval(due: Date) {
  return Math.round((due.getTime() - Date.now()) / 86400000);
}

/**
 * 单卡评分（保留原有调用方式）：读取 → 计算 → 写入。
 * 返回 null 表示卡片不存在或不属于该用户。
 */
export async function rateCard(userId: number, cardId: number, rating: Rating) {
  const existing = await cardDb.getCardById(cardId, userId);
  if (!existing) return null;

  const pending = buildRatingUpdate(existing, rating);
  const saved = await cardDb.updateCard(existing.id, userId, pending.data);
  if (!saved) return null;

  return {
    card: saved,
    nextInterval: toNextInterval(pending.due),
  };
}

/**
 * 连背组原子评分：整组读取、FSRS 计算、写入都在同一个 Prisma 事务内完成。
 * - 组内任一卡片不存在或不属于该用户：返回 null，且不修改任何卡片；
 * - 任一写入失败：事务回滚，组内已写卡片也恢复原状（抛出的异常由调用方处理）。
 */
export async function rateCardsAtomic(
  userId: number,
  ratings: Array<{ cardId: number; rating: Rating }>
) {
  if (ratings.length === 0) return { cards: [] as NonNullable<CardRecord>[] };

  return cardDb.runInTransaction(async (tx) => {
    const existingCards = await cardDb.getCardsByIds(
      tx,
      userId,
      ratings.map((item) => item.cardId)
    );
    const cardById = new Map(existingCards.map((card) => [card.id, card]));

    const pending: RatedUpdate[] = [];
    for (const item of ratings) {
      const existing = cardById.get(item.cardId);
      if (!existing) return null;
      pending.push(buildRatingUpdate(existing, item.rating));
    }

    const cards: NonNullable<CardRecord>[] = [];
    for (const update of pending) {
      const saved = await cardDb.updateCardInTx(tx, update.cardId, userId, update.data);
      if (!saved) throw new Error(`评分事务中的卡片已不存在: ${update.cardId}`);
      cards.push(saved);
    }

    return { cards };
  });
}
