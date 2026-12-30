/**
 * 只同步主题目录（不动经文与用户数据）。
 * 用法：npm run db:topics
 *
 * 主题清单来自 content/topics/*.json（人工审校），这里整表重建 Topic/TopicVerse。
 * 引用到的书卷若尚未导入会先按需补导入（幂等）。
 */
import { prisma } from "../lib/prisma";
import { syncAllTopics } from "../lib/import-topic";

syncAllTopics()
  .then((r) => {
    console.log(`主题同步完成：${r.series} 个系列 / ${r.topics} 个主题 / ${r.verses} 节`);
  })
  .catch((e) => {
    console.error("主题同步失败：", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
