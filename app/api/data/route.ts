import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import * as planDb from "@/db/plan";
import * as cardDb from "@/db/card";
import * as checkinDb from "@/db/checkin";
import * as verseDb from "@/db/verse";
import * as backupDb from "@/db/backup";
import { requireUser } from "@/lib/auth";
import { isValidDateString, parseBackupDateInput } from "@/lib/date";
import { handleApiError } from "@/lib/api-error";

/** 备份请求体上限 10MB（字节） */
const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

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

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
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
    return handleApiError(error, "导出失败");
  }
}

export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    // 请求体大小上限：先看 content-length（若有），再按实际字节数兜底
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > MAX_BACKUP_BYTES) {
        return NextResponse.json({ error: "备份文件过大（最大 10MB）" }, { status: 413 });
      }
    }
    const text = await request.text();
    if (byteLength(text) > MAX_BACKUP_BYTES) {
      return NextResponse.json({ error: "备份文件过大（最大 10MB）" }, { status: 413 });
    }
    if (!text) return NextResponse.json({ error: "请求体为空" }, { status: 400 });
    let backup: unknown;
    try {
      backup = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "备份格式不正确" }, { status: 400 });
    }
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
    if (
      !Array.isArray(rawCards) ||
      rawCards.some(
        (card) =>
          !isRecord(card) ||
          typeof card.verseId !== "number" ||
          !Number.isInteger(card.verseId) ||
          card.verseId <= 0
      )
    ) {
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

    // 所有输入校验完成后，计划替换 + 卡片补建 + 签到补建在同一事务内完成：
    // 任一步出现非「已存在」的异常都会整体回滚，不会留下半恢复状态。
    const skippedCards = await backupDb.restoreUserData(user.id, {
      plan: restoredPlan,
      cards: cards.map((cardData) => ({
        verseId: cardData.verseId as number,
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
      })),
      // 旧备份可能含 notes 字段：笔记功能已移除，静默忽略，保证旧文件仍可导入
      checkins: checkins.map((checkin) => ({
        date: checkin.date as string,
        verseText: checkin.verseText as string | undefined,
      })),
    });

    return NextResponse.json({ success: true, skippedCards });
  } catch (error) {
    if (isUniqueViolation(error)) {
      // restoreUserData 内部已处理卡片/签到的 P2002；到这里说明是其它唯一约束冲突
      return NextResponse.json({ error: "数据冲突，请重试" }, { status: 409 });
    }
    return handleApiError(error, "导入失败");
  }
}

export async function DELETE() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    await backupDb.clearUserData(user.id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "清除失败");
  }
}
