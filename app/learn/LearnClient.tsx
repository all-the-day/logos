"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { compareVerse, generateFillBlanks, densityForStability } from "@/lib/compare";
import { VerseViewer, VerseReciter, VerseResult, verseRefLabel } from "@/components/VerseStudy";
import { recommendRating, PASS_ACCURACY, RATING } from "@/lib/fsrs";
import {
  advance,
  canSkipCurrent,
  createPositions,
  hasAfter,
  isLastMain,
  isSkippedPosition,
  positionTaskIndex,
  positionTotal,
  skipCurrent,
  skippedRemaining,
  type SkipPositions,
} from "@/lib/skip-queue";
import type { PlanInfo, TaskData } from "@/types";

/** 会话配置：控制返回入口、徽标与完成页文案，背诵/比对/评分核心不受影响 */
export interface LearnSessionConfig {
  kind: "today" | "practice" | "topic";
  /** 顶部徽标文案（today 不显示） */
  badge?: string;
  /** 顶部返回链接 */
  returnHref: string;
  returnLabel: string;
  /** 完成页标题 */
  finishTitle: string;
  /** 完成页主按钮（再练一组） */
  finishPrimaryHref: string;
  finishPrimaryLabel: string;
  /** 完成页次要按钮（返回计划） */
  finishSecondaryHref: string;
  finishSecondaryLabel: string;
  /** 最后一项主按钮文案 */
  lastItemLabel: string;
}

const TODAY_SESSION: LearnSessionConfig = {
  kind: "today",
  returnHref: "/plan",
  returnLabel: "计划",
  finishTitle: "今日任务已完成！",
  finishPrimaryHref: "/plan",
  finishPrimaryLabel: "返回",
  finishSecondaryHref: "/plan",
  finishSecondaryLabel: "返回计划",
  lastItemLabel: "完成学习",
};

const PRACTICE_SESSION: LearnSessionConfig = {
  kind: "practice",
  badge: "自由练习",
  returnHref: "/practice",
  returnLabel: "练习",
  finishTitle: "练习完成！",
  finishPrimaryHref: "/practice",
  finishPrimaryLabel: "再练一组",
  finishSecondaryHref: "/plan",
  finishSecondaryLabel: "返回计划",
  lastItemLabel: "完成练习",
};

interface Props {
  plan: PlanInfo | null;
  tasks: TaskData[];
  /** 服务端是否配置了在线语音识别 */
  asrEnabled?: boolean;
  /** 自由练习会话：不依赖计划，完成页文案与返回入口不同 */
  practice?: boolean;
  /** 会话配置（自由练习/主题背经）；未传时按今日学习/自由练习默认配置 */
  session?: LearnSessionConfig;
}

type Mode = "view" | "recite" | "result";

/**
 * 是否需要先进入查看态：新卡，以及含未学经节的连背组（自由练习可能混合范围）。
 * 已学的单节/连背组直接进背诵态，避免先看原文削弱检索练习。
 */
function needsPreview(task: TaskData | undefined) {
  if (!task) return false;
  return task.cardState === "new" || Boolean(task.hasNew);
}

export default function LearnClient({ plan, tasks, asrEnabled = false, practice = false, session }: Props) {
  const sessionCfg =
    session ?? (practice ? PRACTICE_SESSION : TODAY_SESSION);
  const isPracticeLike = sessionCfg.kind !== "today";
  // 自由练习：允许跳过当前项，跳过的项排到本轮末尾的附加区，主轮走完后回头重练。
  // 今日学习与主题背经不走这套调度（skipMode = false）：currentIdx 始终等于 pos.idx。
  const skipMode = sessionCfg.kind === "practice";
  const [pos, setPos] = useState<SkipPositions>(createPositions);
  const currentIdx = skipMode ? positionTaskIndex(tasks.length, pos) ?? tasks.length : pos.idx;
  // 新卡先查看再背诵；复习卡默认直接进入背诵态，避免先看原文削弱检索练习
  const [mode, setMode] = useState<Mode>(() =>
    needsPreview(tasks[0]) ? "view" : "recite"
  );
  const [userInput, setUserInput] = useState("");
  const [submitted, setSubmitted] = useState(""); // 实际用于比对的提交文本（结果页展示"你的提交"）
  const [segments, setSegments] = useState<import("@/lib/compare").DiffSegment[]>([]);
  const [accuracy, setAccuracy] = useState(0);
  const [fillMode, setFillMode] = useState(false);
  const [fillInputs, setFillInputs] = useState<string[]>([]);
  // 通过后点「下一组」才会写库；保存失败时停在这里提示
  const [commitError, setCommitError] = useState("");
  // 语音录音对象 URL 提升到这里：“返回修改”后组件卸载仍能播放
  const [recordingUrl, setRecordingUrl] = useState("");
  // 语音录音/识别进行中：屏蔽 Enter 与提交，避免误触
  const [voiceBusy, setVoiceBusy] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const committingRef = useRef(false); // 防止「下一组」连点重复入库
  // 每张卡本会话的作答次数与最近一次是否通过（进度点用）
  const attemptsRef = useRef(new Map<number, number>());
  const [sessionStats, setSessionStats] = useState<
    Record<number, { attempts: number; passed: boolean }>
  >({});

  const task = tasks[currentIdx];
  const totalTasks = tasks.length;
  // 总项数（主轮 + 附加区）；今日学习/主题背经等同 tasks.length
  const totalItems = skipMode ? positionTotal(totalTasks, pos) : totalTasks;
  const inSkippedReview = skipMode && isSkippedPosition(totalTasks, pos);
  const canSkip = skipMode && canSkipCurrent(totalTasks, pos) && !voiceBusy;
  const isPassage = Boolean(task?.isPassage);
  // 填空偏好只作用于单节；连背组一律不进入填空（顶栏也不显示切换按钮），
  // 避免 fillMode 残留在切到连背组时挖空原文/用空输入比对得 0% 卡死。
  const effectiveFillMode = fillMode && !isPassage;

  const startRecite = useCallback((t: TaskData) => {
    setUserInput("");
    setSegments([]);
    setAccuracy(0);
    // 用入参判断是否连背组：切到连背组时即便 fillMode 仍为 true 也不生成空格
    if (fillMode && !t.isPassage) {
      const density = densityForStability(t.cardStability, t.cardState);
      const blanks = generateFillBlanks(t.content, density);
      setFillInputs(new Array(blanks.blanks.length).fill(""));
    } else {
      setFillInputs([]);
    }
    setMode("recite");
    setTimeout(() => inputRef.current?.focus(), 100);
  }, [fillMode]);

  const handleStartRecite = useCallback(() => {
    startRecite(task);
  }, [task, startRecite]);

  /** 切换到指定原始任务下标：原子清空全部单次背诵状态 */
  const goToTask = useCallback((idx: number) => {
    const t = tasks[idx];
    if (!t) return;
    setUserInput("");
    setSubmitted("");
    setSegments([]);
    setAccuracy(0);
    setFillInputs([]);
    setRecordingUrl(""); // effect cleanup 会 revoke 上一条录音的对象 URL
    if (!needsPreview(t)) {
      startRecite(t); // 已学的单节/组直接背诵（会再初始化填空并聚焦）
    } else {
      setMode("view");
    }
  }, [tasks, startRecite]);

  /**
   * 自由练习的「跳过」：不写库、不计通过，把当前项排到本轮末尾的附加区，
   * 位置前进一步（主轮最后一项有跳过的项时，通过后就回头重练这些项）。
   * 今日学习与主题背经不允许跳过（skipMode = false 时是空操作）。
   */
  const handleSkip = useCallback(() => {
    if (!skipMode || !canSkipCurrent(totalTasks, pos)) return;
    if (voiceBusy) return;
    const nextPos = skipCurrent(totalTasks, pos);
    const nextIdx = positionTaskIndex(totalTasks, nextPos);
    if (nextIdx === undefined) return;
    setPos(nextPos);
    setCommitError("");
    goToTask(nextIdx);
  }, [skipMode, totalTasks, pos, voiceBusy, goToTask]);

  /**
   * 提交默写：只做比对并展示结果，不写库。
   * 未通过 → 只提供「重新练习」；通过 → 「重新练习」或「下一组」，
   * 点「下一组」才把这一组入库评分。
   */
  const handleSubmit = useCallback(() => {
    // 语音录音/识别进行中不允许提交，避免误触
    if (voiceBusy) return;
    // 语音只是输入方式：识别文本填进输入框后，直接走既有文本比对，不另设门槛
    if (!effectiveFillMode && !userInput.trim()) return;
    let finalInput = userInput;
    if (effectiveFillMode) {
      // 填空模式：把用户填入的空还原回整节，再与原文比对
      const density = densityForStability(task.cardStability, task.cardState);
      const { display } = generateFillBlanks(task.content, density);
      let rebuilt = "";
      let cursor = 0;
      for (let i = 0; i < display.length; i++) {
        if (display[i] === "_") {
          rebuilt += fillInputs[cursor] ?? "";
          cursor++;
          i += 2; // 跳过 "___" 剩余的两个下划线
        } else {
          rebuilt += display[i];
        }
      }
      finalInput = rebuilt;
    }
    const result = compareVerse(finalInput, task.content);
    setSegments(result.segments);
    setAccuracy(result.accuracy);
    setSubmitted(finalInput);
    setCommitError("");
    setMode("result");

    const attempts = (attemptsRef.current.get(task.cardId) ?? 0) + 1;
    attemptsRef.current.set(task.cardId, attempts);
    setSessionStats((prev) => ({
      ...prev,
      [task.cardId]: { attempts, passed: result.accuracy >= PASS_ACCURACY },
    }));
  }, [userInput, fillInputs, effectiveFillMode, task, voiceBusy]);

  /** 未通过 / 通过后想再练一遍：清空输入回到默写态，不写库 */
  const handleRetryCurrent = useCallback(() => {
    if (!task) return;
    setUserInput("");
    setSubmitted("");
    setSegments([]);
    setAccuracy(0);
    setFillInputs([]);
    setCommitError("");
    setMode("recite");
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [task]);

  /**
   * 通过后的「下一组」：此时才把评分写入 FSRS，然后进入下一项。
   * 最后一项点它即结束本次会话（不再单独放「完成」按钮）。
   */
  const handleNext = useCallback(async () => {
    if (!task || committingRef.current) return;
    // 防御：只有通过的结果页才能入库并前进；未通过必须原地重练，任何快捷键/入口都不得跳过
    if (mode !== "result" || accuracy < PASS_ACCURACY) return;
    committingRef.current = true;
    setCommitError("");
    try {
      const attempts = sessionStats[task.cardId]?.attempts ?? 1;
      // 补考通过不高于「正确」，避免反复试错拿到跟一次背对一样的间隔
      const rating = Math.min(
        recommendRating(accuracy),
        attempts > 1 ? RATING.GOOD : RATING.EASY
      );
      const res = await fetch("/api/card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          task.isPassage && task.cardIds?.length
            ? { ratings: task.cardIds.map((cardId) => ({ cardId, rating })) }
            : { cardId: task.cardId, rating }
        ),
      });
      if (!res.ok) {
        console.error("评分保存失败", await res.text());
        setCommitError("入库失败，请重试");
        return;
      }
    } catch (e) {
      console.error("评分请求异常", e);
      setCommitError("入库失败，请重试");
      return;
    } finally {
      committingRef.current = false;
    }
    if (skipMode) {
      const nextPos = advance(totalTasks, pos);
      const nextIdx = positionTaskIndex(totalTasks, nextPos);
      if (nextIdx !== undefined) {
        setPos(nextPos);
        goToTask(nextIdx);
      } else {
        // 主轮与附加区都走完：越界位置触发"练习完成"空状态
        setPos(nextPos);
      }
    } else if (pos.idx < totalTasks - 1) {
      setPos({ ...pos, idx: pos.idx + 1 });
      goToTask(pos.idx + 1);
    } else {
      // 最后一节：越界索引触发"今日任务已完成"空状态
      setPos({ ...pos, idx: totalTasks });
    }
  }, [task, mode, accuracy, sessionStats, skipMode, totalTasks, pos, goToTask]);

  // 复习卡初始直接进入背诵态时聚焦输入框
  useEffect(() => {
    if (mode === "recite") {
      const id = setTimeout(() => inputRef.current?.focus(), 100);
      return () => clearTimeout(id);
    }
  }, [mode]);

  // 释放录音对象 URL：换新录音、切换任务或组件卸载时（避免内存泄漏）
  useEffect(() => {
    return () => {
      if (recordingUrl) URL.revokeObjectURL(recordingUrl);
    };
  }, [recordingUrl]);

  // 键盘处理：keydown 只注册一次，通过 ref 读取"最新"的处理器与状态。
  // 避免切换任务后的一小段窗口内，旧监听器（闭包了上一节 task/输入）把 Enter 误接到上一节，
  // 导致"页面显示 1:4、比对却用了 1:2"的跨节串扰。
  // 结果页只保留 Space：通过时等于「下一组」（入库并前进）；未通过时不得前进/结束。
  // 通过判定在 keydown 时按「最新」状态重算，而不是直接调 handleNext（它只依赖
  // accuracy 是否 ≥ 通过线，无法区分是否真的处于通过的结果页）。
  const latest = useRef({
    mode, voiceBusy, passed: accuracy >= PASS_ACCURACY,
    submit: handleSubmit, next: handleNext,
  });
  useEffect(() => {
    latest.current = {
      mode, voiceBusy, passed: accuracy >= PASS_ACCURACY,
      submit: handleSubmit, next: handleNext,
    };
  });
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const l = latest.current;
      // 语音录音/识别期间屏蔽所有学习快捷键，避免误触
      if (l.voiceBusy) {
        if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
          e.preventDefault();
        }
        return;
      }
      if (l.mode === "recite" && e.key === "Enter" && !e.shiftKey) {
        // 焦点在按钮/链接/下拉框上时让原生点击/导航生效，不劫持 Enter；
        // textarea、填空 input 仍提交（保留原行为）。
        const target = e.target;
        if (
          target instanceof HTMLElement &&
          target.closest("button, a, [role='button'], select")
        ) {
          return;
        }
        e.preventDefault();
        l.submit();
      }
      if (l.mode === "result" && (e.key === " " || e.key === "Spacebar")) {
        const target = e.target;
        if (
          target instanceof HTMLElement &&
          target.closest("button, a, input, textarea, select, [contenteditable='true'], [role='button']")
        ) {
          return;
        }
        e.preventDefault();
        // 未通过结果页只有「重新练习」：Space 不得入库、不得跳到下一项或结束
        if (!l.passed) return;
        void l.next();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  if (!plan && !isPracticeLike) {
    return (
      <div className="max-w-lg mx-auto p-4">
        <p className="text-muted-foreground">请先创建学习计划。</p>
        <Link href="/plan" className={cn(buttonVariants({}), "mt-4")}>
          去创建
        </Link>
      </div>
    );
  }

  if (!task) {
    return (
      <div className="max-w-lg mx-auto p-4 text-center space-y-4">
        <p className="text-muted-foreground">{sessionCfg.finishTitle}</p>
        {isPracticeLike ? (
          <div className="space-y-2">
            <Link href={sessionCfg.finishPrimaryHref} className={cn(buttonVariants({}), "w-full")}>
              {sessionCfg.finishPrimaryLabel}
            </Link>
            <Link
              href={sessionCfg.finishSecondaryHref}
              className={cn(buttonVariants({ variant: "outline" }), "w-full")}
            >
              {sessionCfg.finishSecondaryLabel}
            </Link>
          </div>
        ) : (
          <Link href={sessionCfg.finishPrimaryHref} className={buttonVariants({})}>
            返回
          </Link>
        )}
      </div>
    );
  }

  const isReview = task.cardState !== "new";
  const isPassageTask = isPassage;
  const verseLabel = verseRefLabel(task);
  // 首答通过数：只统计"第一次提交就 ≥90%"的项（补考通过不算）
  const firstPassCount = tasks.reduce((count, t) => {
    const stat = sessionStats[t.cardId];
    return count + (stat?.passed && stat.attempts === 1 ? 1 : 0);
  }, 0);

  return (
    <div className="max-w-lg mx-auto p-4 space-y-4">
      {/* 学习页隐藏底部导航，顶部提供显式出口 */}
      <div className="flex items-center justify-between -mt-1">
        <Link
          href={sessionCfg.returnHref}
          className="text-sm text-muted-foreground hover:text-foreground"
        >
          ← 返回{sessionCfg.returnLabel}
        </Link>
      </div>
      <div className="flex items-center justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-medium text-muted-foreground">{verseLabel}</h2>
          {sessionCfg.badge && <Badge variant="outline">{sessionCfg.badge}</Badge>}
          <Badge variant={isReview ? "default" : "secondary"}>
            {isReview ? "复习" : "新卡"}
          </Badge>
          {isPassageTask && <Badge variant="outline">连背 {task.cardIds?.length ?? 1} 节</Badge>}
          {isReview && task.hasNew && <Badge variant="secondary">含新卡</Badge>}
        </div>
        <div className="flex items-center gap-2">
          {!isPassageTask && (
            <Button variant="ghost" size="sm" onClick={() => setFillMode(!fillMode)}>
              {fillMode ? "全文" : "填空"}
            </Button>
          )}
          <Badge variant="outline">
            {inSkippedReview ? `回头重练 ${pos.idx - totalTasks + 1}/${pos.skipped.length}` : `${pos.idx + 1}/${totalItems}`}
          </Badge>
        </div>
      </div>

      {skipMode && (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {inSkippedReview
              ? "回头重练：之前跳过的内容"
              : skippedRemaining(totalTasks, pos) > 0
                ? `已跳过 ${skippedRemaining(totalTasks, pos)} 项，排在后面回头重练`
                : "遇到卡壳的可以先跳过，排在后面回头重练"}
          </span>
        </div>
      )}

      {/*
        进度区合并：分段进度条承担"位置"指示，右侧计数同时显示进度与首答通过数。
        不再单独放一行进度点 + 一行计数，减少视觉噪音。
      */}
      {totalItems > 1 && (
        <div
          className="space-y-1"
          role="group"
          aria-label={`本轮共 ${totalItems} 项，当前第 ${pos.idx + 1} 项，首答通过 ${firstPassCount} 项`}
        >
          <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
            {Array.from({ length: totalItems }, (_, i) => i).map((i) => {
              // 附加区（跳过的项）用稍浅的区分色：仍只表达位置，不使用通过状态色
              const tone =
                i < pos.idx
                  ? "bg-muted-foreground/40"
                  : i === pos.idx
                    ? "bg-primary"
                    : skipMode && i >= totalTasks
                      ? "bg-muted-foreground/10"
                      : "bg-muted-foreground/15";
              return (
                <span
                  key={`pos-${i}`}
                  className={cn("h-full flex-1 rounded-full transition-colors", tone)}
                />
              );
            })}
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>
              {pos.idx + 1}/{totalItems}
            </span>
            <span>首答通过 {firstPassCount}</span>
          </div>
        </div>
      )}

      {mode === "view" && (
        <>
          <VerseViewer
            verse={task}
            onStart={handleStartRecite}
            showFillOption
          />
        </>
      )}

      {mode === "recite" && (
        <VerseReciter
          verse={task}
          fillMode={effectiveFillMode}
          fillDensity={densityForStability(task.cardStability, task.cardState)}
          fillInputs={fillInputs}
          setFillInputs={setFillInputs}
          userInput={userInput}
          setUserInput={setUserInput}
          inputRef={inputRef}
          onSubmit={handleSubmit}
          asrEnabled={asrEnabled}
          recordingUrl={recordingUrl}
          setRecordingUrl={setRecordingUrl}
          onVoiceBusyChange={setVoiceBusy}
        />
      )}

      {/* 跳过只在默写/查看态出现：结果页要么重练（未通过）要么前进（通过），不在这里再给跳过 */}
      {canSkip && mode !== "result" && (
        <div className="flex justify-center">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSkip}
            aria-label="跳过这一项，排在后面回头重练"
          >
            跳过这项
          </Button>
        </div>
      )}

      {mode === "result" && (
        <VerseResult
          verse={task}
          segments={segments}
          accuracy={accuracy}
          passed={accuracy >= PASS_ACCURACY}
          onNext={handleNext}
          nextLabel={
            skipMode
              ? isLastMain(totalTasks, pos)
                ? skippedRemaining(totalTasks, pos) > 0
                  ? "回头重练"
                  : sessionCfg.lastItemLabel
                : hasAfter(totalTasks, pos)
                  ? isPassageTask
                    ? "下一组"
                    : "下一节"
                  : sessionCfg.lastItemLabel
              : currentIdx === totalTasks - 1
                ? sessionCfg.lastItemLabel
                : isPassageTask
                  ? "下一组"
                  : "下一节"
          }
          submitted={submitted}
          commitError={commitError}
          onRetry={handleRetryCurrent}
        />
      )}
    </div>
  );
}