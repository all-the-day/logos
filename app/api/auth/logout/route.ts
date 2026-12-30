import { NextResponse } from "next/server";
import { destroySession } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";
import { isSameOrigin } from "@/lib/login-rate-limit";

// POST /api/auth/logout — 清除 session
export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) {
      return NextResponse.json({ error: "请求来源不被允许" }, { status: 403 });
    }
    await destroySession();
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "退出失败");
  }
}
