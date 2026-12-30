import type { Metadata } from "next";
export const dynamic = "force-dynamic";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import * as topicService from "@/services/topic";
import TopicsClient from "./TopicsClient";
import { TopicRoute } from "./TopicRoute";

export const metadata: Metadata = {
  title: "主题背经 - Logos",
};

export default async function TopicsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  if (!user) redirect("/login");

  const sp = await searchParams;
  const raw = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const topicSlug = raw(sp.topic);

  // 带 topic 参数进入详情/会话页（同一路由，由 TopicRoute 渲染），否则显示目录
  if (topicSlug) {
    return <TopicRoute slug={topicSlug} start={raw(sp.start) === "1"} />;
  }

  const groups = await topicService.getTopicCatalog(user.id);
  return <TopicsClient groups={groups} />;
}
