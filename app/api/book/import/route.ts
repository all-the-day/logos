import { NextResponse } from "next/server";
import { importBookIfNeeded, getAllBookList } from "@/lib/import-book";
import { prisma } from "@/lib/prisma";
import { requireAdmin, requireUser } from "@/lib/auth";
import { handleApiError, parseJsonBody } from "@/lib/api-error";

export async function GET() {
  const user = await requireUser();
  if (!user) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const all = getAllBookList();
    // 已导入书卷 id 集合（一次查询）
    const importedBooks = await prisma.book.findMany({
      select: { id: true },
    });
    const importedIds = new Set(importedBooks.map((b) => b.id));

    const result = all.map((b) => ({ ...b, imported: importedIds.has(b.id) }));
    return NextResponse.json({ books: result });
  } catch (error) {
    return handleApiError(error, "获取书卷列表失败");
  }
}

export async function POST(request: Request) {
  // 书卷导入是全局数据操作，仅管理员可执行
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "需要管理员权限" }, { status: 403 });

  let bookId: number | null = null;
  try {
    const text = await request.text();
    const body = parseJsonBody<{ bookId?: unknown }>(text);
    const rawBookId = body.bookId;
    if (rawBookId === undefined || rawBookId === null) {
      return NextResponse.json({ error: "缺少 bookId" }, { status: 400 });
    }
    if (typeof rawBookId !== "number" || !Number.isInteger(rawBookId) || rawBookId < 1 || rawBookId > 66) {
      return NextResponse.json({ error: "书卷 ID 必须为 1-66 的整数" }, { status: 400 });
    }
    bookId = rawBookId;

    const imported = await importBookIfNeeded(bookId);
    return NextResponse.json({ imported, bookId });
  } catch (error: unknown) {
    // 并发导入同卷时唯一约束冲突，视为已导入而非错误
    const isUniqueConflict =
      error instanceof Error && "code" in error && (error as { code?: string }).code === "P2002";
    if (isUniqueConflict) {
      return NextResponse.json({ imported: false, bookId, alreadyImported: true });
    }
    return handleApiError(error, "导入书卷失败");
  }
}
