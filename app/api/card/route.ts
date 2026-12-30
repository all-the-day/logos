import { NextResponse } from "next/server";
import * as cardDb from "@/db/card";
import * as cardService from "@/services/card";
import { RATING, type Rating } from "@/lib/fsrs";
import { requireUser } from "@/lib/auth";
import { handleApiError, parseJsonBody } from "@/lib/api-error";

const MAX_RATINGS_PER_REQUEST = 50;

function isValidCardId(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isValidRating(value: unknown): value is Rating {
  if (typeof value !== "number" || !Number.isInteger(value)) return false;
  return ([RATING.AGAIN, RATING.HARD, RATING.GOOD, RATING.EASY] as number[]).includes(value);
}

/** 严格解析查询参数 id（"12" → 12；非数字/<=0/NaN → null） */
function parseStrictPositiveIntParam(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const text = await request.text();
    const body = parseJsonBody<{
      cardId?: unknown;
      verseId?: unknown;
      rating?: unknown;
      ratings?: unknown;
    }>(text);
    const { cardId, verseId, rating, ratings } = body;

    // 连背模式：一组一评，ratings 为 [{cardId, rating}, ...]
    if (Array.isArray(ratings)) {
      if (ratings.length === 0) {
        return NextResponse.json({ error: "缺少参数 (ratings)" }, { status: 400 });
      }
      if (ratings.length > MAX_RATINGS_PER_REQUEST) {
        return NextResponse.json(
          { error: `一次最多提交 ${MAX_RATINGS_PER_REQUEST} 张卡片` },
          { status: 400 }
        );
      }
      const seenCardIds = new Set<number>();
      const parsedRatings: Array<{ cardId: number; rating: Rating }> = [];
      for (const item of ratings) {
        const candidate = item as { cardId?: unknown; rating?: unknown } | null;
        if (!isValidCardId(candidate?.cardId) || !isValidRating(candidate?.rating)) {
          return NextResponse.json({ error: "无效的卡片 ID 或评级" }, { status: 400 });
        }
        if (seenCardIds.has(candidate.cardId)) {
          return NextResponse.json({ error: `重复的卡片 ID: ${candidate.cardId}` }, { status: 400 });
        }
        seenCardIds.add(candidate.cardId);
        parsedRatings.push({ cardId: candidate.cardId, rating: candidate.rating });
      }

      // 整组读取、FSRS 计算与写入都在同一事务内：任一卡不存在/非本人/写入失败即整组回滚
      let result: Awaited<ReturnType<typeof cardService.rateCardsAtomic>>;
      try {
        result = await cardService.rateCardsAtomic(user.id, parsedRatings);
      } catch (error) {
        console.error("批量评分写入失败，事务已回滚", error);
        return NextResponse.json({ error: "更新卡片失败" }, { status: 500 });
      }
      if (!result) {
        // 事务已回滚，定位缺失/非本人的卡片返回 404
        for (const item of parsedRatings) {
          const existing = await cardDb.getCardById(item.cardId, user.id);
          if (!existing) {
            return NextResponse.json({ error: `卡片不存在: ${item.cardId}` }, { status: 404 });
          }
        }
        return NextResponse.json({ error: "更新卡片失败" }, { status: 404 });
      }

      return NextResponse.json({ cards: result.cards });
    }

    if ((cardId === undefined || cardId === null) && (verseId === undefined || verseId === null)) {
      return NextResponse.json({ error: "缺少参数 (cardId 或 verseId)" }, { status: 400 });
    }
    if (rating === undefined) {
      return NextResponse.json({ error: "缺少参数 (cardId 或 verseId)" }, { status: 400 });
    }

    if (cardId !== undefined && cardId !== null && !isValidCardId(cardId)) {
      return NextResponse.json({ error: "无效的卡片 ID" }, { status: 400 });
    }
    if (verseId !== undefined && verseId !== null && !isValidCardId(verseId)) {
      return NextResponse.json({ error: "无效的经节 ID" }, { status: 400 });
    }

    if (!isValidRating(rating)) {
      return NextResponse.json({ error: "无效评级" }, { status: 400 });
    }

    // 解析出卡片（scoped to user）
    let existingCard;
    if (cardId !== undefined && cardId !== null) {
      existingCard = await cardDb.getCardById(cardId, user.id);
    } else if (verseId !== undefined && verseId !== null) {
      const cards = await cardDb.getCardsForVerse(verseId, user.id);
      // Use the most recent card (last in array — ordered by creation)
      existingCard = cards.length > 0 ? cards[cards.length - 1] : null;
    }
    if (!existingCard) {
      return NextResponse.json({ error: "卡片不存在" }, { status: 404 });
    }

    const result = await cardService.rateCard(user.id, existingCard.id, rating);
    if (!result) {
      return NextResponse.json({ error: "卡片不存在" }, { status: 404 });
    }

    return NextResponse.json({
      card: result.card,
      nextInterval: result.nextInterval,
    });
  } catch (error) {
    return handleApiError(error, "更新卡片失败");
  }
}

export async function GET(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const { searchParams } = new URL(request.url);
    const verseId = searchParams.get("verseId");

    if (verseId !== null) {
      const parsedVerseId = parseStrictPositiveIntParam(verseId);
      if (parsedVerseId === null) {
        return NextResponse.json({ error: "无效的经节 ID" }, { status: 400 });
      }
      const cards = await cardDb.getCardsForVerse(parsedVerseId, user.id);
      return NextResponse.json({ cards });
    }

    const cards = await cardDb.getDueCards(user.id);
    return NextResponse.json({ cards });
  } catch (error) {
    return handleApiError(error, "获取卡片失败");
  }
}
