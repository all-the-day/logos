import { NextResponse } from "next/server";
import * as userDb from "@/db/user";
import { verifyPassword, createSession } from "@/lib/auth";
import { cookies } from "next/headers";
import { handleApiError, parseJsonBody } from "@/lib/api-error";
import {
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailures,
  isSameOrigin,
} from "@/lib/login-rate-limit";

const COOKIE_NAME = "logos_session";

// POST /api/auth/login — 账号+密码登录，设置 session cookie
export async function POST(request: Request) {
  try {
    if (!isSameOrigin(request)) {
      return NextResponse.json({ error: "请求来源不被允许" }, { status: 403 });
    }

    const text = await request.text();
    const body = parseJsonBody<{ username?: unknown; password?: unknown }>(text);
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!username || !password) {
      return NextResponse.json({ error: "请输入账号和密码" }, { status: 400 });
    }

    const limit = checkLoginRateLimit(request, username);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "尝试次数过多，请稍后再试" },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
      );
    }

    const user = await userDb.findByUsername(username);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      recordLoginFailure(request, username);
      return NextResponse.json({ error: "账号或密码错误" }, { status: 401 });
    }

    clearLoginFailures(request, username);
    const token = await createSession(user.id);
    const store = await cookies();
    store.set(COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 30 * 86400,
      path: "/",
    });

    return NextResponse.json({
      user: { id: user.id, username: user.username, name: user.name, role: user.role },
    });
  } catch (error) {
    return handleApiError(error, "登录失败");
  }
}
