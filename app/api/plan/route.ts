import { NextResponse } from "next/server";
import * as planService from "@/services/plan";
import * as planDb from "@/db/plan";
import * as cardDb from "@/db/card";
import * as verseDb from "@/db/verse";
import { requireUser } from "@/lib/auth";
import { ApiError, handleApiError, parseJsonBody } from "@/lib/api-error";

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** 校验书卷 ID 为整数且已导入（存在对应 Book 行） */
async function requireExistingBookId(value: unknown): Promise<number> {
  if (!isPositiveInt(value)) {
    throw new ApiError(400, "书卷 ID 无效");
  }
  const book = await verseDb.getBookById(value);
  if (!book) {
    throw new ApiError(400, "书卷尚未导入，请先导入对应书卷");
  }
  return value;
}

function validateVersesPerDay(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 10) {
    throw new ApiError(400, "每日节数需为 1-10 的整数");
  }
  return value;
}

function validateReciteMode(value: unknown): "single" | "passage" | undefined {
  if (value === undefined) return undefined;
  if (value !== "single" && value !== "passage") {
    throw new ApiError(400, "背诵模式不正确");
  }
  return value;
}

function validatePassageSize(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 2 || value > 10) {
    throw new ApiError(400, "每组节数需为 2-10 的整数");
  }
  return value;
}

export async function GET() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const planDetails = await planService.getActivePlanDetails(user.id);
    if (!planDetails) {
      return NextResponse.json({ plan: null });
    }
    const progress = await cardDb.getCardProgress(planDetails.plan.bookId, user.id);
    return NextResponse.json({ ...planDetails, progress });
  } catch (error) {
    return handleApiError(error, "获取计划失败");
  }
}

export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const text = await request.text();
    const body = parseJsonBody<{
      bookId?: unknown;
      versesPerDay?: unknown;
      reciteMode?: unknown;
      passageSize?: unknown;
    }>(text);
    if (body.bookId === undefined || body.bookId === null) {
      return NextResponse.json({ error: "缺少参数" }, { status: 400 });
    }
    const bookId = await requireExistingBookId(body.bookId);
    const versesPerDay = validateVersesPerDay(body.versesPerDay);
    const mode = validateReciteMode(body.reciteMode) ?? "single";
    const size = validatePassageSize(body.passageSize) ?? 5;

    // 原子：同一事务内停用旧计划（软删）+ 创建新计划 + 为新书卷幂等补建卡片
    const plan = await planService.createPlanWithCards(user.id, bookId, versesPerDay, mode, size);

    return NextResponse.json({ plan });
  } catch (error) {
    return handleApiError(error, "创建计划失败");
  }
}

export async function PUT(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const text = await request.text();
    const body = parseJsonBody<{
      bookId?: unknown;
      versesPerDay?: unknown;
      reciteMode?: unknown;
      passageSize?: unknown;
    }>(text);
    if (body.versesPerDay === undefined) {
      return NextResponse.json({ error: "每日节数需为 1-10 的整数" }, { status: 400 });
    }
    const versesPerDay = validateVersesPerDay(body.versesPerDay);
    const reciteMode = validateReciteMode(body.reciteMode);
    const passageSize = validatePassageSize(body.passageSize);
    // bookId 若提供则必须为正整数且已导入；不能用 truthy 判断（0 会被静默忽略）
    let bookId: number | undefined;
    if (body.bookId !== undefined) {
      bookId = await requireExistingBookId(body.bookId);
    }

    const plan = await planService.updatePlanWithCards(user.id, {
      ...(bookId !== undefined ? { bookId } : {}),
      versesPerDay,
      ...(reciteMode !== undefined ? { reciteMode } : {}),
      ...(passageSize !== undefined ? { passageSize } : {}),
    });
    if (!plan) {
      return NextResponse.json({ error: "没有活动计划" }, { status: 404 });
    }

    return NextResponse.json({ plan });
  } catch (error) {
    return handleApiError(error, "更新计划失败");
  }
}

export async function DELETE() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const plan = await planDb.getActivePlan(user.id);
    if (plan) {
      // 只软删计划，不删卡片（卡片是永久学习资产，旧书卷到期卡继续进复习队列）
      await planDb.deletePlan(plan.id, user.id);
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "删除计划失败");
  }
}
