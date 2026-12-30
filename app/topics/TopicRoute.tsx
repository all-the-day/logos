/**
 * 主题详情路由组件（Server Component）。
 * 由 app/topics/page.tsx 在带 ?topic= 参数时渲染。
 * 主题 slug 存在时显示详情（开始按钮）；?start=1 且卡片已补建时进入背诵会话（LearnClient）。
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import * as topicService from "@/services/topic";
import LearnClient from "@/app/learn/LearnClient";
import TopicDetailClient from "./TopicDetailClient";
import type { LearnSessionConfig } from "@/app/learn/LearnClient";

export async function TopicRoute({ slug, start }: { slug: string; start?: boolean }) {
  const user = await requireUser();
  if (!user) redirect("/login");

  if (start) {
    const result = await topicService.getTopicTasks(user.id, slug);
    if (result.ok) {
      const session: LearnSessionConfig = {
        kind: "topic",
        badge: "主题背经",
        returnHref: `/topics?topic=${encodeURIComponent(slug)}`,
        returnLabel: "主题",
        finishTitle: "主题背诵完成！",
        finishPrimaryHref: `/topics?topic=${encodeURIComponent(slug)}`,
        finishPrimaryLabel: "回到主题",
        finishSecondaryHref: "/topics",
        finishSecondaryLabel: "全部主题",
        lastItemLabel: "完成背诵",
      };
      return (
        <LearnClient
          plan={null}
          tasks={JSON.parse(JSON.stringify(result.tasks))}
          asrEnabled={false}
          session={session}
        />
      );
    }
    // 队列读取失败（主题不存在 / 卡缺失 409）：回详情页带错误提示
  }

  const detail = await topicService.getTopicDetail(user.id, slug);
  if (!detail) {
    return (
      <div className="max-w-lg mx-auto p-4 space-y-3">
        <Link href="/topics" className="text-sm text-muted-foreground hover:text-foreground">
          ← 返回主题
        </Link>
        <p className="text-sm text-muted-foreground">没有找到该主题。</p>
      </div>
    );
  }

  return <TopicDetailClient detail={detail} error={start ? "主题数据已变化，请重新开始" : null} />;
}
