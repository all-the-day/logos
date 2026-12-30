import { NextResponse } from "next/server";
import * as feedbackDb from "@/db/feedback";
import { requireUser } from "@/lib/auth";
import { handleApiError, parseJsonBody } from "@/lib/api-error";
import { consumeKeyRateLimit } from "@/lib/login-rate-limit";

const FEEDBACK_MAX_PER_WINDOW = 5;
const FEEDBACK_WINDOW_MS = 60_000;

export async function GET() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    // admin 可查全部反馈（含提交人）；普通用户只查自己的
    const feedback =
      user.role === "admin"
        ? await feedbackDb.getAllFeedbackForAdmin()
        : await feedbackDb.getAllFeedback(user.id);
    return NextResponse.json({ feedback });
  } catch (error) {
    return handleApiError(error, "获取反馈失败");
  }
}

export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const text = await request.text();
    const body = parseJsonBody<{ type?: unknown; content?: unknown }>(text);
    const { type, content: rawContent } = body;
    if (typeof rawContent !== "string") {
      return NextResponse.json({ error: "缺少 type 或 content" }, { status: 400 });
    }
    const content = rawContent.trim();
    if (!type || !content) {
      return NextResponse.json({ error: "缺少 type 或 content" }, { status: 400 });
    }
    if (!["bug", "suggestion", "other"].includes(type as string)) {
      return NextResponse.json({ error: "无效类型" }, { status: 400 });
    }
    if (content.length > 2000) {
      return NextResponse.json({ error: "内容过长（最多 2000 字）" }, { status: 400 });
    }

    // 输入校验通过后才计入限流窗口（无效提交不消耗配额）
    const limit = consumeKeyRateLimit(`feedback:${user.id}`, FEEDBACK_MAX_PER_WINDOW, FEEDBACK_WINDOW_MS);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "提交太频繁，请稍后再试" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const feedback = await feedbackDb.createFeedback(user.id, type as string, content);
    return NextResponse.json({ feedback });
  } catch (error) {
    return handleApiError(error, "提交反馈失败");
  }
}

export async function PATCH(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });
  if (user.role !== "admin") {
    return NextResponse.json({ error: "仅管理员可修改反馈状态" }, { status: 403 });
  }

  try {
    const text = await request.text();
    const body = parseJsonBody<{ id?: unknown; status?: unknown }>(text);
    const { id, status } = body;
    const numericId = Number(id);
    if (!id || !Number.isSafeInteger(numericId) || numericId <= 0) {
      return NextResponse.json({ error: "参数无效" }, { status: 400 });
    }
    if (!["open", "resolved"].includes(status as string)) {
      return NextResponse.json({ error: "参数无效" }, { status: 400 });
    }

    const result = await feedbackDb.updateFeedbackStatusAdmin(numericId, status as string);
    if (result.count === 0) {
      return NextResponse.json({ error: "反馈不存在" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "更新反馈失败");
  }
}
