/**
 * 用户数据备份恢复 / 清除的事务封装（只做 DB 层事务编排，不含 HTTP 逻辑）。
 *
 * 语义：
 * - 恢复：计划替换 + 卡片补建 + 签到补建在同一个 Prisma 事务内完成；
 *   卡片/签到撞 `@@unique([userId, verseId])` / `@@unique([userId, date])`（P2002）视为
 *   「已存在跳过」（卡片计入 skippedCards，已存在的卡片不覆盖原进度），
 *   其它任何异常都会向上抛出并使整个事务回滚。
 * - 清除：卡片 + 签到 + 计划在同一事务内删除。
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import * as cardDb from "@/db/card";
import * as checkinDb from "@/db/checkin";
import * as planDb from "@/db/plan";

export interface BackupPlanInput {
  bookId: number;
  versesPerDay: number;
  reciteMode: "single" | "passage";
  passageSize: number;
}

export interface BackupCardInput {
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
}

export interface BackupCheckinInput {
  date: string;
  verseText?: string;
}

export interface RestoreInput {
  plan: BackupPlanInput | null;
  cards: BackupCardInput[];
  checkins: BackupCheckinInput[];
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * 恢复用户数据（事务）。返回 skippedCards：已存在而跳过的卡片数。
 * 抛出的异常由调用方收敛为 500。
 */
export async function restoreUserData(userId: number, input: RestoreInput): Promise<number> {
  return prisma.$transaction(async (tx) => {
    if (input.plan) {
      await planDb.replaceActivePlanInTx(
        tx,
        userId,
        input.plan.bookId,
        input.plan.versesPerDay,
        input.plan.reciteMode,
        input.plan.passageSize
      );
    }

    let skippedCards = 0;
    for (const cardData of input.cards) {
      try {
        await cardDb.createCardFromBackup(
          userId,
          {
            verseId: cardData.verseId,
            stability: cardData.stability,
            difficulty: cardData.difficulty,
            elapsedDays: cardData.elapsedDays,
            scheduledDays: cardData.scheduledDays,
            reps: cardData.reps,
            lapses: cardData.lapses,
            state: cardData.state,
            lastReview: cardData.lastReview,
            due: cardData.due,
            introducedAt: cardData.introducedAt,
          },
          tx
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          skippedCards++;
          continue;
        }
        throw error;
      }
    }

    for (const checkin of input.checkins) {
      try {
        await checkinDb.createCheckin(userId, checkin.date, checkin.verseText, tx);
      } catch (error) {
        if (isUniqueViolation(error)) continue;
        throw error;
      }
    }

    return skippedCards;
  });
}

/** 清除用户全部卡片 + 签到 + 计划（事务） */
export async function clearUserData(userId: number) {
  return prisma.$transaction(async (tx) => {
    await cardDb.deleteAllCards(userId, tx);
    await checkinDb.deleteAllCheckins(userId, tx);
    await planDb.deleteAllPlans(userId, tx);
  });
}
