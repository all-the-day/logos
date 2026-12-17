import { NextResponse } from "next/server";
import * as planDb from "@/db/plan";
import * as cardDb from "@/db/card";
import * as checkinDb from "@/db/checkin";
import * as verseDb from "@/db/verse";
import { requireUser } from "@/lib/auth";
import { isValidDateString, parseBackupDateInput } from "@/lib/date";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPrismaNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 2147483647
  );
}

export async function GET() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const plan = await planDb.getActivePlan(user.id);
    const cards = await cardDb.getAllCards(user.id);
    const checkins = await checkinDb.getAllCheckins(user.id);

    const data = { plan, cards, checkins, exportedAt: new Date().toISOString() };
    return NextResponse.json(data);
  } catch (error) {
    const msg = error instanceof Error ? error.message : "导出失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const text = await request.text();
    if (!text) return NextResponse.json({ error: "请求体为空" }, { status: 400 });
    const backup: unknown = JSON.parse(text);
    if (!isRecord(backup)) {
      return NextResponse.json({ error: "备份格式不正确" }, { status: 400 });
    }

    let restoredPlan: {
      bookId: number;
      versesPerDay: number;
      reciteMode: "single" | "passage";
      passageSize: number;
    } | null = null;
    if (backup.plan != null) {
      if (!isRecord(backup.plan)) {
        return NextResponse.json({ error: "计划数据格式不正确" }, { status: 400 });
      }
      const { bookId, versesPerDay } = backup.plan;
      const reciteMode = backup.plan.reciteMode ?? "single";
      const passageSize = backup.plan.passageSize ?? 5;
      if (
        !Number.isInteger(bookId) ||
        !Number.isInteger(versesPerDay) ||
        (versesPerDay as number) < 1 ||
        (versesPerDay as number) > 10 ||
        (reciteMode !== "single" && reciteMode !== "passage") ||
        !Number.isInteger(passageSize) ||
        (passageSize as number) < 2 ||
        (passageSize as number) > 10
      ) {
        return NextResponse.json({ error: "计划数据超出有效范围" }, { status: 400 });
      }
      if (!(await verseDb.getBookById(bookId as number))) {
        return NextResponse.json({ error: "备份中的书卷尚未导入，请先导入经文后重试" }, { status: 400 });
      }
      restoredPlan = {
        bookId: bookId as number,
        versesPerDay: versesPerDay as number,
        reciteMode,
        passageSize: passageSize as number,
      };
    }

    const rawCards = backup.cards ?? [];
    if (!Array.isArray(rawCards) || rawCards.some((card) => !isRecord(card) || !Number.isInteger(card.verseId) || (card.verseId as number) <= 0)) {
      return NextResponse.json({ error: "卡片数据格式不正确" }, { status: 400 });
    }
    const cards = rawCards as Array<Record<string, unknown>>;
    for (const card of cards) {
      for (const key of ["stability", "difficulty"]) {
        if (card[key] !== undefined && (typeof card[key] !== "number" || !Number.isFinite(card[key]))) {
          return NextResponse.json({ error: "卡片评分数据格式不正确" }, { status: 400 });
        }
      }
      for (const key of ["elapsedDays", "scheduledDays", "reps", "lapses"]) {
        if (card[key] !== undefined && !isPrismaNonNegativeInt(card[key])) {
          return NextResponse.json({ error: "卡片整数数据格式不正确" }, { status: 400 });
        }
      }
      if (card.state !== undefined && !["new", "learning", "review", "relearning"].includes(String(card.state))) {
        return NextResponse.json({ error: "卡片状态不正确" }, { status: 400 });
      }
      for (const key of ["lastReview", "due", "introducedAt"]) {
        if (card[key] != null && !parseBackupDateInput(card[key])) {
          return NextResponse.json({ error: "卡片日期格式不正确" }, { status: 400 });
        }
      }
    }
    const verseIds = cards.map((card) => card.verseId as number);
    const availableVerseIds = await verseDb.getExistingVerseIds(verseIds);
    const missingVerseCount = new Set(verseIds.filter((id) => !availableVerseIds.has(id))).size;
    if (missingVerseCount > 0) {
      return NextResponse.json(
        { error: `当前资料库缺少备份引用的 ${missingVerseCount} 节经文，请先导入对应书卷后重试` },
        { status: 400 }
      );
    }

    const rawCheckins = backup.checkins ?? [];
    if (!Array.isArray(rawCheckins) || rawCheckins.some((checkin) => !isRecord(checkin))) {
      return NextResponse.json({ error: "签到数据格式不正确" }, { status: 400 });
    }
    const checkins = rawCheckins as Array<Record<string, unknown>>;
    if (
      checkins.some(
        (checkin) =>
          typeof checkin.date !== "string" ||
          !isValidDateString(checkin.date) ||
          (checkin.verseText != null && typeof checkin.verseText !== "string")
      )
    ) {
      return NextResponse.json({ error: "签到日期或内容格式不正确" }, { status: 400 });
    }

    // 所有输入校验完成后再开始写入，避免坏备份先删除现有计划。
    if (restoredPlan) {
      await planDb.replaceActivePlan(
        user.id,
        restoredPlan.bookId,
        restoredPlan.versesPerDay,
        restoredPlan.reciteMode,
        restoredPlan.passageSize
      );
    }

    let skippedCards = 0;
    if (cards.length > 0) {
      const existingCardIds = new Set((await cardDb.getAllCards(user.id)).map((card) => card.verseId));
      for (const cardData of cards) {
        const verseId = cardData.verseId as number;
        if (existingCardIds.has(verseId)) continue;
        try {
          await cardDb.createCardFromBackup(user.id, {
            verseId,
            stability: cardData.stability as number | undefined,
            difficulty: cardData.difficulty as number | undefined,
            elapsedDays: cardData.elapsedDays as number | undefined,
            scheduledDays: cardData.scheduledDays as number | undefined,
            reps: cardData.reps as number | undefined,
            lapses: cardData.lapses as number | undefined,
            state: cardData.state as string | undefined,
            lastReview: parseBackupDateInput(cardData.lastReview),
            due: parseBackupDateInput(cardData.due) ?? undefined,
            introducedAt: parseBackupDateInput(cardData.introducedAt),
          });
          existingCardIds.add(verseId);
        } catch {
          skippedCards++;
        }
      }
    }

    // 旧备份可能含 notes 字段：笔记功能已移除，静默忽略，保证旧文件仍可导入
    for (const checkin of checkins) {
      try {
        await checkinDb.createCheckin(user.id, checkin.date as string, checkin.verseText as string | undefined);
      } catch { /* skip duplicates */ }
    }

    return NextResponse.json({ success: true, skippedCards });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "导入失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    await cardDb.deleteAllCards(user.id);
    await checkinDb.deleteAllCheckins(user.id);
    await planDb.deleteAllPlans(user.id);
    return NextResponse.json({ success: true });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "清除失败";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
