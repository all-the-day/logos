/**
 * 只同步纲目（不动经文与用户数据）。
 * 用法：npm run db:outline
 *
 * 部署时的常规路径是 `npm run db:seed`（顺带同步纲目）；这个脚本给「纲目解析规则
 * 改了、只想刷新纲目」的场景用。
 */
import { prisma } from "../lib/prisma";
import { syncAllOutlines } from "../lib/import-outline";

syncAllOutlines()
  .then((r) => {
    console.log(`纲目同步完成：${r.books} 卷 / ${r.rows} 条`);
  })
  .catch((e) => {
    console.error("纲目同步失败：", e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
