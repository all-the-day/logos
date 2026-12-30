import { NextResponse } from "next/server";
import * as verseDb from "@/db/verse";
import { requireUser } from "@/lib/auth";
import { handleApiError } from "@/lib/api-error";

/** 严格解析正整数 ID 参数（"12" → 12；"abc"、"12.5"、"-1"、"0" → null） */
function parsePositiveIntParam(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

export async function GET(request: Request) {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const { searchParams } = new URL(request.url);
    const raw = searchParams.get("verseId");
    if (!raw) {
      return NextResponse.json({ error: "缺少 verseId" }, { status: 400 });
    }
    const verseId = parsePositiveIntParam(raw);
    if (verseId === null) {
      return NextResponse.json({ error: "无效的 verseId" }, { status: 400 });
    }
    const annotation = await verseDb.getVerseAnnotations(verseId);
    return NextResponse.json({ annotation });
  } catch (error) {
    return handleApiError(error, "获取注解失败");
  }
}
