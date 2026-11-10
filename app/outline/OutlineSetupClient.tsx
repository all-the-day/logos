"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import BookSelector from "@/components/BookSelector";
import type { OutlineBookSummary } from "@/services/outline";

interface Props {
  /** 全部有纲目的书卷 */
  books: OutlineBookSummary[];
  /** 进行中计划的书卷：有值时书卷锁死，不提供选择器 */
  planBook?: { bookId: number; bookName: string } | null;
  /** 参数校验失败时回填刚才的选择 */
  initial?: { bookId?: number; tier?: number };
  error?: string | null;
}

/**
 * 档位就是「背到第几层」：第 1 档是本卷最粗的一级（主干），往上逐层累加。
 * 档位的层级由每卷实际存在的层决定，所以不同书卷「第 1 档」对应的原始层级可能不同。
 */
function tierLabel(tier: number, level: number): string {
  if (tier === 1) return "主干";
  if (tier === 2) return "细目";
  if (tier === 3) return "细目二层";
  return `第 ${level} 层`;
}

export default function OutlineSetupClient({
  books,
  planBook = null,
  initial,
  error,
}: Props) {
  const router = useRouter();
  const [pickedBookId, setPickedBookId] = useState<number | null>(initial?.bookId ?? null);
  const [tier, setTier] = useState<number>(initial?.tier ?? 1);

  // 有进行中的计划时书卷跟着计划走，不让人在这里切到别的卷
  const bookId = planBook ? planBook.bookId : pickedBookId;

  const book = useMemo(
    () => books.find((b) => b.bookId === bookId) ?? null,
    [books, bookId]
  );

  const selectableBooks = useMemo(
    () => books.map((b) => ({ id: b.bookId, name: b.bookName })),
    [books]
  );

  const handleSelectBook = useCallback((id: number) => {
    setPickedBookId(id);
    setTier(1); // 换卷后档位数可能变少，回到最粗一档
  }, []);

  const handleStart = useCallback(() => {
    if (!bookId) return;
    // 有计划时 book 由服务端从计划推导，链接里不带 book
    const params = new URLSearchParams({ tier: String(tier) });
    if (!planBook) params.set("book", String(bookId));
    router.push(`/outline?${params.toString()}`);
  }, [bookId, tier, planBook, router]);

  const current = book?.tiers.find((t) => t.tier === tier) ?? null;

  return (
    <div className="max-w-lg mx-auto p-4 space-y-4">
      <h1 className="sr-only">背纲目</h1>
      <div className="flex items-center justify-between">
        <h2 className="font-medium">背纲目</h2>
        <Link href="/plan" className="text-sm text-muted-foreground hover:text-foreground">
          返回计划
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>选择书卷与层级</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {planBook ? (
            <div className="rounded-lg border bg-secondary/50 p-3">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{planBook.bookName}</span>
                <Badge variant="secondary">当前计划</Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                纲目跟着计划书卷走。要背别的书卷，请先在计划页换书卷或删除计划。
              </p>
            </div>
          ) : (
            <div>
              <label className="text-sm font-medium mb-2 block">选择书卷</label>
              <BookSelector
                books={selectableBooks}
                selectedId={bookId}
                onSelect={handleSelectBook}
              />
              <p className="text-xs text-muted-foreground mt-1">
                当前没有进行中的计划，可以自由选择任意书卷。
              </p>
            </div>
          )}

          <div>
            <span className="text-sm font-medium mb-2 block">背到哪一层</span>
            {book ? (
              <div className="space-y-2">
                {book.tiers.map((t) => (
                  <button
                    key={t.tier}
                    type="button"
                    onClick={() => setTier(t.tier)}
                    aria-pressed={t.tier === tier}
                    className={`w-full flex items-center justify-between rounded-lg border px-3 py-2 text-sm transition-colors ${
                      t.tier === tier
                        ? "border-primary bg-primary/5 text-foreground"
                        : "bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                    }`}
                  >
                    <span className="font-medium">
                      第 {t.tier} 档 · {tierLabel(t.tier, t.level)}
                    </span>
                    <span className="text-xs">{t.count} 条</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">先选书卷，再选层级。</p>
            )}
            <p className="text-xs text-muted-foreground mt-2">
              第 1 档是本卷最粗的大段，最适合先背下来；往后每档在上一档基础上累加更细的条目。
              部分书卷（如撒母耳记下、列王记下）在恢复本里是上一卷的续篇，纲目起点层级不同，这里已按卷内实际层级排成档位。
            </p>
          </div>

          {current && (
            <div className="text-sm text-muted-foreground p-3 bg-secondary rounded-lg">
              {book?.bookName} · 第 {current.tier} 档
              {` · 共 ${current.count} 条`}
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}

          <Button className="w-full" disabled={!bookId} onClick={handleStart}>
            开始背纲目
          </Button>

          <p className="text-xs text-muted-foreground">
            默写时只写标题正文（如「称义」「定罪」），编号与经节范围不用写，结果页会给出供核对。
            每次一组，达到 90% 才算通过；背纲目不写入复习安排。
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
