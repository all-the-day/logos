import type { Metadata } from "next";
export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import * as outlineService from "@/services/outline";
import * as planDb from "@/db/plan";
import OutlineSetupClient from "./OutlineSetupClient";
import OutlineSessionClient from "./OutlineSessionClient";

export const metadata: Metadata = {
  title: "背纲目 - Logos",
};

type SearchParams = Record<string, string | string[] | undefined>;

function num(value: string | string[] | undefined): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  return Number.isInteger(n) ? n : undefined;
}

/**
 * 背纲目：按「书卷 × 层级档位」串背恢复本纲目。
 *
 * 书卷跟着当前计划走（有计划时锁死为计划书卷，只有无计划时才允许自由选卷），
 * 所以有计划时链接里不带 book，只带 tier。
 *
 * 只读页面（不建卡片、不写 FSRS、不占配额），所以没有对应的 API Route，
 * 全部数据在 Server Component 里读好后传给客户端组件。
 * 入口在计划页，不进底部导航（底部导航固定为计划/设置两项）。
 */
export default async function OutlinePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  if (!user) redirect("/login");

  const sp = await searchParams;
  const tier = num(sp.tier);
  const requestedBook = num(sp.book);

  const plan = await planDb.getActivePlan(user.id);
  const planBookId = plan?.bookId ?? null;

  const books = await outlineService.getOutlineBooks();
  const planBookEntry = planBookId
    ? books.find((b) => b.bookId === planBookId) ?? null
    : null;
  const planBook = planBookEntry
    ? { bookId: planBookEntry.bookId, bookName: planBookEntry.bookName }
    : null;

  // 有计划却带着另一卷的 book 参数：明确告知，不静默改成别的卷
  if (planBook && requestedBook !== undefined && requestedBook !== planBook.bookId) {
    return (
      <OutlineSetupClient
        books={books}
        planBook={planBook}
        initial={{ tier }}
        error={`当前计划是《${planBook.bookName}》，只能背该卷纲目`}
      />
    );
  }

  const bookId = planBook ? planBook.bookId : requestedBook;

  if (bookId === undefined || tier === undefined) {
    return <OutlineSetupClient books={books} planBook={planBook} initial={{ bookId, tier }} />;
  }

  const result = await outlineService.getOutlineSession(bookId, tier);
  if (!result.ok) {
    return (
      <OutlineSetupClient
        books={books}
        planBook={planBook}
        initial={{ bookId, tier }}
        error={result.error}
      />
    );
  }

  return <OutlineSessionClient session={result.session} lockedBook={Boolean(planBook)} />;
}
