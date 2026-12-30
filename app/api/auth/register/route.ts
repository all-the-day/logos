import { NextResponse } from "next/server";
import * as userDb from "@/db/user";
import { hashPassword, requireAdmin } from "@/lib/auth";
import { handleApiError, parseJsonBody } from "@/lib/api-error";

// POST /api/auth/register — 仅管理员创建账号
export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json({ error: "需要管理员权限" }, { status: 403 });
  }

  try {
    const text = await request.text();
    const body = parseJsonBody<{ username?: unknown; name?: unknown; password?: unknown }>(text);
    const username = typeof body.username === "string" ? body.username : "";
    const name = typeof body.name === "string" ? body.name : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!username || !name || !password) {
      return NextResponse.json({ error: "请填写账号、昵称和密码" }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json({ error: "密码至少 6 位" }, { status: 400 });
    }

    const normalizedUsername = username.trim();
    if (normalizedUsername.length < 2) {
      return NextResponse.json({ error: "账号至少 2 个字符" }, { status: 400 });
    }

    const existing = await userDb.findByUsername(normalizedUsername);
    if (existing) {
      return NextResponse.json({ error: "该账号已存在" }, { status: 409 });
    }

    const user = await userDb.createUser(normalizedUsername, name.trim(), hashPassword(password));
    return NextResponse.json({
      user: { id: user.id, username: user.username, name: user.name, role: user.role },
    });
  } catch (error) {
    return handleApiError(error, "创建账号失败");
  }
}
