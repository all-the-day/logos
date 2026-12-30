"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import DiffSpans from "@/components/DiffSpans";
import { cn } from "@/lib/utils";
import { compareOutlineSubmission, type OutlineComparison } from "@/lib/outline";
import { PASS_ACCURACY } from "@/lib/fsrs";
import type { OutlineSession } from "@/services/outline";

type Mode = "view" | "recite" | "result";

interface GroupStat {
  attempts: number;
  passed: boolean;
}

/**
 * 背纲目会话：一卷 × 一档，按组推进。
 *
 * 动线与 /learn 保持一致（主动回忆、90% 通过线、通过才前进、无跳过无完成按钮），
 * 但这里不写任何数据：背纲目是独立的参考背诵系列，不建卡片、不写 FSRS、不占每日配额。
 */
export default function OutlineSessionClient({
  session,
  lockedBook = false,
}: {
  session: OutlineSession;
  /** 书卷是否锁定为当前计划（有计划时为 true，链接不再带 book 参数） */
  lockedBook?: boolean;
}) {
  const [groupIdx, setGroupIdx] = useState(0);
  const [mode, setMode] = useState<Mode>("view");
  const [userInput, setUserInput] = useState("");
  const [comparison, setComparison] = useState<OutlineComparison | null>(null);
  const [done, setDone] = useState(false);
  const [stats, setStats] = useState<Record<number, GroupStat>>({});
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const group = session.groups[groupIdx];
  const totalGroups = session.groups.length;
  const passed = (comparison?.accuracy ?? 0) >= PASS_ACCURACY;

  const goToGroup = useCallback((idx: number) => {
    setGroupIdx(idx);
    setUserInput("");
    setComparison(null);
    setMode("view");
  }, []);

  const handleStartRecite = useCallback(() => {
    setUserInput("");
    setComparison(null);
    setMode("recite");
    setTimeout(() => inputRef.current?.focus(), 100);
  }, []);

  /** 提交默写：逐条比对，只展示结果，不写库 */
  const handleSubmit = useCallback(() => {
    if (!group || !userInput.trim()) return;
    const result = compareOutlineSubmission(userInput, group.rows);
    setComparison(result);
    setMode("result");
    setStats((prev) => ({
      ...prev,
      [groupIdx]: {
        attempts: (prev[groupIdx]?.attempts ?? 0) + 1,
        passed: result.accuracy >= PASS_ACCURACY,
      },
    }));
  }, [group, groupIdx, userInput]);

  /** 重新练习：清空输入原地重背同一组，不限次数 */
  const handleRetry = useCallback(() => {
    setUserInput("");
    setComparison(null);
    setMode("recite");
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

  /** 通过后前进：最后一组点它即结束 */
  const handleNext = useCallback(() => {
    if (groupIdx < totalGroups - 1) goToGroup(groupIdx + 1);
    else setDone(true);
  }, [groupIdx, totalGroups, goToGroup]);

  // 结果页 Space = 下一组。只在通过时生效——未通过必须原地重背，
  // 否则一个空格就能跳过没背下来的内容。默写态不接管 keyboard（Enter 要用来换行）。
  const latest = useRef({ mode, passed, next: handleNext });
  useEffect(() => {
    latest.current = { mode, passed, next: handleNext };
  });
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const l = latest.current;
      if (l.mode !== "result" || !l.passed) return;
      if (e.key === " " || e.key === "Spacebar") {
        // 焦点在按钮/链接/输入框/可编辑元素上时让原生动作生效，不前进
        // （如聚焦「重新练习」按 Space 不应跳到下一组）。
        const target = e.target;
        if (
          target instanceof HTMLElement &&
          target.closest(
            "button, a, input, textarea, select, [contenteditable='true'], [role='button']"
          )
        ) {
          return;
        }
        e.preventDefault();
        l.next();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  // 背诵态自动聚焦（首次进入由 handleStartRecite 负责，这里兜住重练与切组）
  useEffect(() => {
    if (mode === "recite") {
      const id = setTimeout(() => inputRef.current?.focus(), 100);
      return () => clearTimeout(id);
    }
  }, [mode]);

  const firstPassCount = useMemo(
    () =>
      Object.values(stats).filter((s) => s.passed && s.attempts === 1).length,
    [stats]
  );

  if (session.groups.length === 0) {
    return (
      <div className="max-w-lg mx-auto p-4 space-y-4 text-center">
        <p className="text-muted-foreground">这一档还没有纲目内容。</p>
        <Link href="/outline" className={cn(buttonVariants({}), "w-full")}>
          换一卷
        </Link>
      </div>
    );
  }

  if (done) {
    return (
      <div className="max-w-lg mx-auto p-4 space-y-4 text-center">
        <h1 className="sr-only">背纲目</h1>
        <p className="text-muted-foreground">纲目背完了！</p>
        <p className="text-sm text-muted-foreground">
          {session.bookName} · 第 {session.tier} 档 · 共 {session.total} 条
        </p>
        <div className="space-y-2">
          <Link href="/outline" className={cn(buttonVariants({}), "w-full")}>
            换一档或换一卷
          </Link>
          <Link
            href={
              lockedBook
                ? `/outline?tier=${session.tier}`
                : `/outline?book=${session.bookId}&tier=${session.tier}`
            }
            className={cn(buttonVariants({ variant: "outline" }), "w-full")}
          >
            再背一遍
          </Link>
          <Link
            href="/plan"
            className={cn(buttonVariants({ variant: "outline" }), "w-full")}
          >
            返回计划
          </Link>
        </div>
      </div>
    );
  }

  const groupLabel = group.path.length > 0 ? group.path.join(" › ") : "";

  return (
    <div className="max-w-lg mx-auto p-4 space-y-4">
      <h1 className="sr-only">背纲目</h1>

      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-medium text-muted-foreground">{session.bookName}</h2>
          <Badge variant="outline">纲目 第 {session.tier} 档</Badge>
          <Badge variant="secondary">共 {session.total} 条</Badge>
        </div>
        <Badge variant="outline">
          {groupIdx + 1}/{totalGroups}
        </Badge>
      </div>

      {/*
        进度点只表示位置，不用通过状态色——通过与否由结果页按钮语义色表达，
        与 /learn 的约定一致，避免同一语义出现两套颜色。
      */}
      {totalGroups > 1 && (
        <div
          className="flex items-center justify-between gap-2"
          role="group"
          aria-label={`本轮共 ${totalGroups} 组，首答通过 ${firstPassCount} 组`}
        >
          <div className="flex flex-wrap items-center gap-1">
            {session.groups.map((_, i) => {
              const tone =
                i < groupIdx
                  ? "bg-muted-foreground/40"
                  : i === groupIdx
                    ? "bg-primary"
                    : "bg-muted-foreground/15";
              return (
                <span
                  key={i}
                  className={cn("h-1.5 w-3 rounded-full transition-colors", tone)}
                />
              );
            })}
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">
            首答 {firstPassCount}/{totalGroups}
          </span>
        </div>
      )}

      {mode === "view" && (
        <Card>
          <CardContent className="pt-6 space-y-4">
            <p className="text-xl leading-relaxed font-medium">
              第 {groupIdx + 1} 组 · 共 {group.rows.length} 条
            </p>
            <p className="text-sm text-muted-foreground">
              按顺序默写这一组的 {group.rows.length} 条标题，一行一条。
            </p>
            <Button className="w-full" onClick={handleStartRecite}>
              开始默写
            </Button>
          </CardContent>
        </Card>
      )}

      {mode === "recite" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span>默写纲目</span>
              <span className="text-sm font-normal text-muted-foreground">
                第 {groupIdx + 1} 组 · {group.rows.length} 条
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <textarea
              ref={inputRef}
              value={userInput}
              onChange={(e) => setUserInput(e.target.value)}
              rows={Math.min(18, Math.max(6, group.rows.length + 1))}
              aria-label={`默写第 ${groupIdx + 1} 组的 ${group.rows.length} 条纲目，一行一条`}
              placeholder={`一行一条，共 ${group.rows.length} 条\n按顺序写标题正文即可，编号和经节范围不用写`}
              className="w-full px-3 py-2 border rounded-md bg-background text-base leading-relaxed resize-y"
            />
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Enter 换行；写完点「提交」比对。
              </p>
              <Button onClick={handleSubmit} disabled={!userInput.trim()}>
                提交
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {mode === "result" && comparison && (
        <OutlineResult
          comparison={comparison}
          passed={passed}
          groupLabel={groupLabel}
          submitted={userInput}
          onRetry={handleRetry}
          onNext={handleNext}
        />
      )}
    </div>
  );
}

function OutlineResult({
  comparison,
  passed,
  groupLabel,
  submitted,
  onRetry,
  onNext,
}: {
  comparison: OutlineComparison;
  passed: boolean;
  groupLabel: string;
  submitted: string;
  onRetry: () => void;
  onNext: () => void;
}) {
  // 与 /learn 一致：没有「完成」按钮。最后一组点「下一组」即结束会话。
  const nextLabel = "下一组";

  return (
    <div className="space-y-4">
      {/*
        与 /learn 同一套语义：不单独显示「通过/未通过」文字，用按钮颜色表达状态。
        未通过只有橙色「重新练习」；通过时「重新练习」（次要）+ 绿色「下一组」（主）。
        aria-label 带状态，不单靠颜色（WCAG 1.4.1）。
      */}
      <div className="flex items-center justify-end gap-1.5">
        <Button
          variant={passed ? "outline" : "default"}
          size="sm"
          onClick={onRetry}
          aria-label={passed ? `通过，再背一遍${groupLabel ? `（${groupLabel}）` : ""}` : "未通过，重新练习"}
          className={cn(!passed && "bg-orange-700 text-white hover:bg-orange-800")}
        >
          重新练习
        </Button>
        {passed && (
          <Button
            size="sm"
            onClick={onNext}
            aria-label={`通过，${nextLabel}`}
            className="bg-green-700 text-white hover:bg-green-800"
          >
            {nextLabel}
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2">
            <span className="truncate">比对结果</span>
            <span className="text-sm font-normal text-muted-foreground">
              准确率 {(comparison.accuracy * 100).toFixed(0)}%
            </span>
          </CardTitle>
          {groupLabel && (
            <p className="text-xs text-muted-foreground truncate">{groupLabel}</p>
          )}
        </CardHeader>
        <CardContent className="space-y-3">
          {comparison.lines.map((line, i) => {
            const hasDiff = line.segments.some((s) => s.tag !== "correct");
            return (
              <div key={i} className="space-y-1">
                <p className="text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">第 {i + 1} 条</span>
                  {line.numberLabel && <span> · {line.numberLabel}</span>}
                  {line.rangeLabel && <span> · {line.rangeLabel}</span>}
                  <span className={hasDiff ? " text-orange-600" : " text-green-600"}>
                    {hasDiff ? ` · 准确率 ${(line.accuracy * 100).toFixed(0)}%` : " · 完整"}
                  </span>
                </p>
                <div className="text-base leading-relaxed">
                  <DiffSpans segments={line.segments} />
                </div>
              </div>
            );
          })}

          {comparison.extraLines.length > 0 && (
            <p className="text-xs text-muted-foreground">
              多写了 {comparison.extraLines.length} 行：
              <span className="text-red-400"> {comparison.extraLines.join(" / ")}</span>
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>你的提交</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-base leading-relaxed whitespace-pre-wrap text-muted-foreground">
            {submitted}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
