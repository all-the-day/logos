"use client";

import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { TopicCatalogGroup } from "@/services/topic";

interface Props {
  groups: TopicCatalogGroup[];
}

/**
 * 主题背经目录：单列分组列表（类似系统设置/阅读 APP），不做方格卡片网格。
 * 基础工具（自由练习 / 背纲目）收纳在页首「基础」分区。
 */
export default function TopicsClient({ groups }: Props) {
  return (
    <div className="max-w-lg mx-auto p-4 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">主题背经</h1>
        <Link href="/plan" className="text-sm text-muted-foreground hover:text-foreground">
          ← 返回计划
        </Link>
      </div>

      {/* 基础分区：自由练习 / 背纲目 收纳 */}
      <section aria-labelledby="topics-basic">
        <h3 id="topics-basic" className="text-xs font-medium text-muted-foreground mb-2 px-1">
          基础
        </h3>
        <Card className="py-0 overflow-hidden">
          <CardContent className="p-0 divide-y">
            <Link
              href="/practice"
              className="flex items-center justify-between px-4 py-3 min-h-12 hover:bg-accent/50"
            >
              <span className="text-sm font-medium">自由练习</span>
              <span className="text-xs text-muted-foreground">指定章节 →</span>
            </Link>
            <Link
              href="/outline"
              className="flex items-center justify-between px-4 py-3 min-h-12 hover:bg-accent/50"
            >
              <span className="text-sm font-medium">背纲目</span>
              <span className="text-xs text-muted-foreground">按层级背诵 →</span>
            </Link>
          </CardContent>
        </Card>
      </section>

      {/* 主题系列：按系列分组 + 细分隔线 */}
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground text-center py-6">
          主题内容正在准备中，请稍后再来～
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.series} aria-label={group.series}>
            <h3 className="text-xs font-medium text-muted-foreground mb-2 px-1">
              {group.series}
            </h3>
            <Card className="py-0 overflow-hidden">
              <CardContent className="p-0 divide-y">
                {group.topics.map((topic) => (
                  <Link
                    key={topic.slug}
                    href={`/topics?topic=${encodeURIComponent(topic.slug)}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 min-h-12 hover:bg-accent/50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{topic.name}</span>
                        <Badge variant="outline" className="text-[10px] shrink-0">
                          已学 {topic.learnedCount}/{topic.verseCount}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">
                        {topic.summary}
                      </p>
                    </div>
                    <span className="text-xs text-muted-foreground shrink-0">›</span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </section>
        ))
      )}

      <p className="text-[11px] text-muted-foreground text-center pt-2">
        主题经节取自恢复本经文；已学进度与今日学习共用同一份记忆
      </p>
    </div>
  );
}
