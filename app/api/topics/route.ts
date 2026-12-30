import { NextResponse } from "next/server";
import * as topicService from "@/services/topic";
import { requireUser } from "@/lib/auth";
import { MAX_TOPIC_SLUG_LENGTH, SLUG_RE } from "@/lib/topic";

/** 开始主题背经：校验主题存在 + 幂等补建卡片（写操作） */
export async function POST(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const text = await request.text();
    if (!text) return NextResponse.json({ error: "请求体为空" }, { status: 400 });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "请求参数格式不正确" }, { status: 400 });
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "请求参数不正确" }, { status: 400 });
    }

    const slug = (body as Record<string, unknown>).slug;
    if (typeof slug !== "string" || !slug.trim()) {
      return NextResponse.json({ error: "缺少主题标识" }, { status: 400 });
    }
    const cleanSlug = slug.trim();
    if (cleanSlug.length > MAX_TOPIC_SLUG_LENGTH || !SLUG_RE.test(cleanSlug)) {
      return NextResponse.json({ error: "主题标识格式不正确" }, { status: 400 });
    }

    const result = await topicService.startTopic(user.id, cleanSlug);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ slug: cleanSlug, count: result.count, created: result.created });
  } catch (error) {
    // 不把 Prisma/内部错误原文回传客户端
    console.error("开始主题背经失败", error);
    return NextResponse.json({ error: "开始主题背经失败，请稍后重试" }, { status: 500 });
  }
}
