"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { TopicDetail } from "@/services/topic";

interface Props {
  detail: TopicDetail;
  /** 页面带 error 时展示（如队列为空/数据变化） */
  error?: string | null;
}

/**
 * 主题详情：标题 + 摘要 + 细进度条 + 连着的经节引用列表 + 底部唯一主按钮「开始这一组」。
 * 点击后 POST /api/topics 补卡，再跳 /topics?topic=slug&start=1 进入背诵会话。
 */
export default function TopicDetailClient({ detail, error }: Props) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(error ?? null);
  const [, startTransition] = useTransition();

  const handleStart = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/topics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: detail.slug }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(data?.error || `无法开始主题背诵 (${res.status})`);
        return;
      }
      startTransition(() => {
        router.push(`/topics?topic=${encodeURIComponent(detail.slug)}&start=1`);
      });
    } catch (e) {
      setErrorMsg(`网络错误：${e instanceof Error ? e.message : "无法连接服务器"}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto p-4 space-y-4">
      <div className="flex items-center justify-between">
        <Link href="/topics" className="text-sm text-muted-foreground hover:text-foreground">
          ← 返回主题
        </Link>
        <Link href="/plan" className="text-sm text-muted-foreground hover:text-foreground">
          返回计划
        </Link>
      </div>

      <div>
        <h1 className="text-xl font-semibold">{detail.name}</h1>
        <p className="text-sm text-muted-foreground mt-1">{detail.summary}</p>
      </div>

      {/* 细进度条：已学 X/N */}
      <div className="space-y-1">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <span
            className="block h-full rounded-full bg-primary transition-all"
            style={{
              width: `${detail.verseCount ? (detail.learnedCount / detail.verseCount) * 100 : 0}%`,
            }}
          />
        </div>
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>已学 {detail.learnedCount}/{detail.verseCount} 节</span>
          <span>{detail.series}</span>
        </div>
      </div>

      {errorMsg && (
        <p className="text-sm text-destructive" role="alert">
          {errorMsg}
        </p>
      )}

      <Card className="py-0 overflow-hidden">
        <CardContent className="p-0 divide-y">
          {detail.verses.map((v) => (
            <div key={v.position} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="text-sm">{v.reference}</span>
              <span className="text-xs text-muted-foreground">
                {v.state === "mastered" ? "已掌握" : v.state === "learning" ? "学习中" : "新的"}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="sticky bottom-4">
        <Button className="w-full" onClick={handleStart} disabled={submitting}>
          {submitting ? "正在准备…" : `开始背诵（共 ${detail.verseCount} 节）`}
        </Button>
      </div>
    </div>
  );
}
