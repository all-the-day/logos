"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import Link from "next/link";
import { cn } from "@/lib/utils";
import ProgressBar, { ProgressLegend } from "@/components/ProgressBar";
import BookSelector from "@/components/BookSelector";
import { useToast } from "@/components/ToastProvider";
import { getTodayLabel } from "@/lib/date";
import type {
  BookInfo,
  PlanInfo,
  CardProgress,
  DailyVerse,
} from "@/types";

interface PlanClientProps {
  planDetails: {
    plan: PlanInfo | null;
    book: BookInfo | null;
    totalVerses: number;
    workdays: number;
  } | null;
  progress: CardProgress | null;
  books: BookInfo[];
  checkin: { checkedIn: boolean; streak: number };
  dailyVerse: DailyVerse | null;
  todaySummary: { review: number; new: number } | null;
  todayReviewed: number;
  todayNewCount: number;
}

export default function PlanClient({
  planDetails,
  progress,
  books,
  checkin,
  dailyVerse,
  todaySummary,
  todayReviewed,
  todayNewCount,
}: PlanClientProps) {
  const [selectedBook, setSelectedBook] = useState<number | null>(null);
  const [versesPerDay, setVersesPerDay] = useState(3);
  const [reciteMode, setReciteMode] = useState<"single" | "passage">("single");
  const [passageSize, setPassageSize] = useState(5);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [checkinState, setCheckinState] = useState(checkin);
  const [checkinError, setCheckinError] = useState<string | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);
  // 签到成功后的短暂过渡态：先显示「已签到 ✓」再切换为金句
  const [justCheckedIn, setJustCheckedIn] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editVersesPerDay, setEditVersesPerDay] = useState(planDetails?.plan?.versesPerDay ?? 3);
  const [editBookId, setEditBookId] = useState<number | null>(planDetails?.plan?.bookId ?? null);
  const [editReciteMode, setEditReciteMode] = useState<"single" | "passage">(
    planDetails?.plan?.reciteMode ?? "single"
  );
  const [editPassageSize, setEditPassageSize] = useState(planDetails?.plan?.passageSize ?? 5);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const { toast } = useToast();
  // 签到成功后的过渡计时器：组件卸载时清理，避免卸载后 setState
  const justCheckedInTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (justCheckedInTimerRef.current) {
        clearTimeout(justCheckedInTimerRef.current);
        justCheckedInTimerRef.current = null;
      }
    };
  }, []);

  const openEdit = () => {
    setEditVersesPerDay(planDetails?.plan?.versesPerDay ?? 3);
    setEditBookId(planDetails?.plan?.bookId ?? null);
    setEditReciteMode(planDetails?.plan?.reciteMode ?? "single");
    setEditPassageSize(planDetails?.plan?.passageSize ?? 5);
    setEditError(null);
    setEditOpen(true);
  };

  const handleCreate = useCallback(async () => {
    if (!selectedBook) return;
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookId: selectedBook,
          versesPerDay,
          reciteMode,
          passageSize: reciteMode === "passage" ? passageSize : 5,
        }),
      });
      if (res.ok) {
        // 创建成功后直接开始学习，文案与行为一致
        window.location.href = "/learn";
      } else {
        const data = await res.json().catch(() => null);
        setCreateError(data?.error || `创建失败 (${res.status})`);
      }
    } catch (e) {
      setCreateError(`网络错误：${e instanceof Error ? e.message : "无法连接服务器"}`);
    } finally {
      setCreating(false);
    }
  }, [selectedBook, versesPerDay, reciteMode, passageSize]);

  const handleDelete = useCallback(async () => {
    if (!confirm("确定要删除当前计划吗？")) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/plan", { method: "DELETE" });
      if (res.ok) {
        window.location.reload();
      } else {
        const data = await res.json().catch(() => null);
        toast(data?.error || `删除失败 (${res.status})，请重试`, "error");
      }
    } catch {
      toast("网络错误，删除失败，请重试", "error");
    } finally {
      setDeleting(false);
    }
  }, [toast]);

  const handleSaveEdit = useCallback(async () => {
    if (!editVersesPerDay) return;
    setSaving(true);
    setEditError(null);
    try {
      const res = await fetch("/api/plan", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editBookId ? { bookId: editBookId } : {}),
          versesPerDay: editVersesPerDay,
          reciteMode: editReciteMode,
          passageSize: editReciteMode === "passage" ? editPassageSize : 5,
        }),
      });
      if (res.ok) {
        window.location.reload();
      } else {
        const data = await res.json().catch(() => null);
        setEditError(data?.error || `保存失败 (${res.status})`);
      }
    } catch (e) {
      setEditError(`网络错误：${e instanceof Error ? e.message : "无法连接服务器"}`);
    } finally {
      setSaving(false);
    }
  }, [editBookId, editVersesPerDay, editReciteMode, editPassageSize]);

  const handleCheckin = useCallback(async () => {
    setCheckingIn(true);
    setCheckinError(null);
    try {
      const res = await fetch("/api/checkin", { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        setCheckinState({ checkedIn: true, streak: data.streak });
        // 短暂显示「已签到 ✓」过渡，再切换为金句
        setJustCheckedIn(true);
        if (justCheckedInTimerRef.current) clearTimeout(justCheckedInTimerRef.current);
        justCheckedInTimerRef.current = setTimeout(() => {
          setJustCheckedIn(false);
          justCheckedInTimerRef.current = null;
        }, 1200);
      } else {
        const data = await res.json().catch(() => null);
        setCheckinError(data?.error || `签到失败（${res.status}），请重试`);
      }
    } catch {
      setCheckinError("网络错误，签到失败，请重试");
    } finally {
      setCheckingIn(false);
    }
  }, []);

  if (!planDetails?.plan) {
    return (
      <div className="max-w-lg mx-auto p-4 space-y-6">
        <p className="text-muted-foreground">
          还没有学习计划，创建一个开始背经吧。
        </p>
        <Card>
          <CardHeader>
            <CardTitle as="h1">新建背诵计划</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div role="group" aria-label="选择书卷">
              <div className="text-sm font-medium mb-2 block">选择书卷</div>
              <BookSelector
                books={books}
                selectedId={selectedBook}
                onSelect={setSelectedBook}
              />
            </div>
            <div role="group" aria-label="每日节数">
              <div className="text-sm font-medium mb-2 block">每日节数</div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" aria-label="减少每日节数"
                  onClick={() => setVersesPerDay(Math.max(1, versesPerDay - 1))}>
                  -
                </Button>
                <span aria-live="polite" className="w-12 text-center font-medium">{versesPerDay}</span>
                <Button variant="outline" size="sm" aria-label="增加每日节数"
                  onClick={() => setVersesPerDay(Math.min(10, versesPerDay + 1))}>
                  +
                </Button>
                <span className="text-sm text-muted-foreground ml-2">节/天</span>
              </div>
            </div>
            <div role="group" aria-label="背诵模式">
              <div className="text-sm font-medium mb-2 block">背诵模式</div>
              <div className="flex gap-2">
                <Button
                  variant={reciteMode === "single" ? "default" : "outline"}
                  size="sm"
                  aria-pressed={reciteMode === "single"}
                  onClick={() => setReciteMode("single")}
                >
                  单节精背
                </Button>
                <Button
                  variant={reciteMode === "passage" ? "default" : "outline"}
                  size="sm"
                  aria-pressed={reciteMode === "passage"}
                  onClick={() => setReciteMode("passage")}
                >
                  连背多节
                </Button>
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                单节：一节一次评分；连背：按组默背，整组一次比对与评分。
              </p>
            </div>
            {reciteMode === "passage" && (
              <div role="group" aria-label="每组节数">
                <div className="text-sm font-medium mb-2 block">每组节数</div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" aria-label="减少每组节数"
                    onClick={() => setPassageSize(Math.max(2, passageSize - 1))}>
                    -
                  </Button>
                  <span aria-live="polite" className="w-12 text-center font-medium">{passageSize}</span>
                  <Button variant="outline" size="sm" aria-label="增加每组节数"
                    onClick={() => setPassageSize(Math.min(10, passageSize + 1))}>
                    +
                  </Button>
                  <span className="text-sm text-muted-foreground ml-2">节/组</span>
                </div>
                {versesPerDay >= 2 && versesPerDay < passageSize && (
                  <p className="text-xs text-muted-foreground mt-1">
                    每日新卡 {versesPerDay} 节，新卡连背组最多 {versesPerDay} 节（复习组不受此限）。
                  </p>
                )}
              </div>
            )}
            {selectedBook && (
              <div className="text-sm text-muted-foreground p-3 bg-secondary rounded-lg">
                书卷：<span className="font-medium text-foreground">{books.find(b => b.id === selectedBook)?.name}</span>
              </div>
            )}
            <Button className="w-full" size="lg" disabled={!selectedBook || creating}
              onClick={handleCreate}>
              {creating ? "创建中..." : "创建计划并开始学习"}
            </Button>
            {createError && (
              <p className="text-sm text-red-600">{createError}</p>
            )}
          </CardContent>
        </Card>

        <div className="text-center space-y-2">
          <p className="text-sm text-muted-foreground">想先随手练几节？可以不建计划，直接指定经节。</p>
          <div className="flex items-center justify-center flex-wrap gap-2">
            <Link href="/topics" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
              主题背经
            </Link>
            <Link href="/practice" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
              自由练习
            </Link>
            <Link href="/outline" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
              背纲目
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const { plan, book } = planDetails;
  const review = todaySummary?.review ?? 0;
  const newCount = todaySummary?.new ?? 0;
  const hasTasks = review + newCount > 0;
  // 新卡进度按计划书卷统计；自由练习可超额引入，进度条按每日目标封顶显示
  const newProgress = Math.min(todayNewCount, plan.versesPerDay);

  return (
    <div className="max-w-lg mx-auto px-4 pt-4 flex flex-col min-h-[calc(100vh-5rem)] space-y-4">

      <h1 className="sr-only">今日背诵计划</h1>

      <div className="text-sm text-muted-foreground">
        {getTodayLabel()}
      </div>

      {/* 今日任务卡（唯一 CTA → /learn） */}
      <Card>
        <CardHeader>
          <CardTitle as="h2">今日任务</CardTitle>
          <div className="text-sm text-muted-foreground">
            待复习 {review} 节 · 新经文 {newCount} 节
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {hasTasks ? (
            <Link href="/learn" className={cn(buttonVariants({ size: "lg" }), "w-full")}>
              开始今日学习
            </Link>
          ) : (
            <Button className="w-full" size="lg" disabled>
              今日已完成
            </Button>
          )}
          <div className="text-sm text-muted-foreground text-center">
            今日已完成 {todayReviewed} 节
          </div>
          <div className="text-sm text-muted-foreground text-center">
            新卡进度 {newProgress}/{plan.versesPerDay} 节
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all"
              style={{
                width: `${plan.versesPerDay > 0 ? Math.min(100, (newProgress / plan.versesPerDay) * 100) : 0}%`,
              }}
            />
          </div>
        </CardContent>
      </Card>

      {/* 签到→金句槽位（原样保留）：未签到显示签到卡，已签到显示每日金句 */}
      {!checkinState.checkedIn ? (
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm text-muted-foreground">今日签到</div>
                <div className="text-2xl font-bold">未签到</div>
                <div className="text-sm text-muted-foreground">
                  连续 {checkinState.streak} 天
                </div>
              </div>
              <Button onClick={handleCheckin} size="lg" disabled={checkingIn}>
                {checkingIn ? "签到中..." : "签到"}
              </Button>
            </div>
            {checkinError && (
              <p role="alert" className="text-sm text-red-600 mt-3">
                {checkinError}
              </p>
            )}
          </CardContent>
        </Card>
      ) : dailyVerse ? (
        <div className="text-center py-8 px-6 space-y-3">
          {justCheckedIn && (
            <p className="text-sm font-medium text-green-600" role="status">
              已签到 ✓ 连续 {checkinState.streak} 天
            </p>
          )}
          <p className="text-xl leading-relaxed max-w-[66%] mx-auto">{dailyVerse.content}</p>
          <p className="text-sm text-muted-foreground">
            {dailyVerse.book} {dailyVerse.chapter}:{dailyVerse.section}
          </p>
        </div>
      ) : null}

      {/* 书卷进度卡（纯展示 + "…"菜单删除计划） */}
      <Card className="mt-auto shadow-md border-muted/60">
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle as="h2" className="shrink-0">{book?.name}</CardTitle>
            <div className="flex items-center gap-2">
              {/* 图例移到标题行：三项之和即全书节数，省掉「已学 X/总数」那一行 */}
              {progress && (
                <ProgressLegend
                  mastered={progress.mastered}
                  learning={progress.learning}
                  newCount={progress.new}
                  compact
                />
              )}
              <details className="relative">
                <summary
                  className="list-none cursor-pointer p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary relative after:absolute after:-inset-2.5 after:content-['']"
                  aria-label="更多操作"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="w-4 h-4"
                  >
                    <circle cx="12" cy="5" r="1" />
                    <circle cx="12" cy="12" r="1" />
                    <circle cx="12" cy="19" r="1" />
                  </svg>
                </summary>
                <div className="absolute right-0 mt-2 w-36 rounded-md border bg-background shadow-md z-10 overflow-hidden">
                  <button
                    className="w-full text-left px-3 py-2 text-sm hover:bg-secondary cursor-pointer"
                    onClick={() => { openEdit(); }}
                  >
                    修改计划
                  </button>
                  <button
                    className="w-full text-left px-3 py-2 text-sm text-red-600 hover:bg-secondary cursor-pointer"
                    onClick={handleDelete}
                    disabled={deleting}
                  >
                    {deleting ? "删除中..." : "删除计划"}
                  </button>
                </div>
              </details>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {progress && (
            <ProgressBar
              mastered={progress.mastered}
              learning={progress.learning}
              newCount={progress.new}
              total={progress.total}
            />
          )}
          {/* 底部信息行：三个次要入口并列（主题背经 / 自由练习 / 背纲目），不再各占一张卡片。
              gap-4（16px）配合链接伪元素的 after:-inset-2（各外扩 8px），相邻触控热区刚好不重叠。 */}
          <div className="flex items-center justify-end flex-wrap gap-4">
            <Link
              href="/topics"
              className={cn(
                "shrink-0 inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs text-muted-foreground hover:text-foreground hover:border-foreground/30 transition-colors relative after:absolute after:-inset-2 after:content-['']"
              )}
            >
              主题背经
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-3 h-3"
              >
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </Link>
            <Link
              href="/practice"
              className={cn(
                "shrink-0 inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs text-muted-foreground hover:text-foreground hover:border-foreground/30 transition-colors relative after:absolute after:-inset-2 after:content-['']"
              )}
            >
              自由练习
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-3 h-3"
              >
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </Link>
            <Link
              href="/outline"
              className="shrink-0 inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs text-muted-foreground hover:text-foreground hover:border-foreground/30 transition-colors relative after:absolute after:-inset-2 after:content-['']"
            >
              背纲目
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-3 h-3"
              >
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </Link>
          </div>
        </CardContent>
      </Card>

      {/* 修改计划弹窗：改每日节数，可选换书卷（旧书卷卡片保留） */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>修改计划</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div role="group" aria-label="选择书卷">
              <div className="text-sm font-medium mb-2 block">选择书卷</div>
              <BookSelector
                books={books}
                selectedId={editBookId}
                onSelect={setEditBookId}
              />
            </div>
            <div role="group" aria-label="每日节数">
              <div className="text-sm font-medium mb-2 block">每日节数</div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" aria-label="减少每日节数"
                  onClick={() => setEditVersesPerDay(Math.max(1, editVersesPerDay - 1))}>
                  -
                </Button>
                <span aria-live="polite" className="w-12 text-center font-medium">{editVersesPerDay}</span>
                <Button variant="outline" size="sm" aria-label="增加每日节数"
                  onClick={() => setEditVersesPerDay(Math.min(10, editVersesPerDay + 1))}>
                  +
                </Button>
                <span className="text-sm text-muted-foreground ml-2">节/天</span>
              </div>
            </div>
            <div role="group" aria-label="背诵模式">
              <div className="text-sm font-medium mb-2 block">背诵模式</div>
              <div className="flex gap-2">
                <Button
                  variant={editReciteMode === "single" ? "default" : "outline"}
                  size="sm"
                  aria-pressed={editReciteMode === "single"}
                  onClick={() => setEditReciteMode("single")}
                >
                  单节精背
                </Button>
                <Button
                  variant={editReciteMode === "passage" ? "default" : "outline"}
                  size="sm"
                  aria-pressed={editReciteMode === "passage"}
                  onClick={() => setEditReciteMode("passage")}
                >
                  连背多节
                </Button>
              </div>
            </div>
            {editReciteMode === "passage" && (
              <div role="group" aria-label="每组节数">
                <div className="text-sm font-medium mb-2 block">每组节数</div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" aria-label="减少每组节数"
                    onClick={() => setEditPassageSize(Math.max(2, editPassageSize - 1))}>
                    -
                  </Button>
                  <span aria-live="polite" className="w-12 text-center font-medium">{editPassageSize}</span>
                  <Button variant="outline" size="sm" aria-label="增加每组节数"
                    onClick={() => setEditPassageSize(Math.min(10, editPassageSize + 1))}>
                    +
                  </Button>
                  <span className="text-sm text-muted-foreground ml-2">节/组</span>
                </div>
                {editVersesPerDay >= 2 && editVersesPerDay < editPassageSize && (
                  <p className="text-xs text-muted-foreground mt-1">
                    每日新卡 {editVersesPerDay} 节，新卡连背组最多 {editVersesPerDay} 节（复习组不受此限）。
                  </p>
                )}
              </div>
            )}
            <Button className="w-full" disabled={!editBookId || saving}
              onClick={handleSaveEdit}>
              {saving ? "保存中..." : "保存"}
            </Button>
            {editError && (
              <p className="text-sm text-red-600">{editError}</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
