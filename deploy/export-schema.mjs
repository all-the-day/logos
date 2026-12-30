/**
 * CI 用：把刚用 `prisma db push` 建好的全新空库的 DDL（CREATE TABLE）导出为 schema-expected.sql，
 * 供服务器 `deploy/check-schema.py` 在切换版本前校验生产库是否已具备所需表与字段。
 *
 * 用法：DATABASE_URL="file:/tmp/expected.db" node deploy/export-schema.mjs /tmp/schema-expected.sql
 */
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");

const dbUrl = process.env.DATABASE_URL || "";
if (!dbUrl.startsWith("file:") || dbUrl.includes("dev.db")) {
  console.error("拒绝：DATABASE_URL 必须指向临时文件（不能是 dev.db）");
  process.exit(1);
}
const dbPath = dbUrl.slice("file:".length);
const outPath = process.argv[2];
if (!outPath) {
  console.error("缺少输出路径参数");
  process.exit(1);
}

const db = new DatabaseSync(dbPath, { readonly: true });
const rows = db
  .prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  )
  .all();
db.close();

if (rows.length === 0) {
  console.error("未读取到任何业务表 DDL");
  process.exit(1);
}

const sql = rows.map((r) => r.sql + ";").join("\n\n") + "\n";
writeFileSync(resolve(outPath), sql, "utf8");
console.log(`已导出 ${rows.length} 张表的预期 DDL → ${outPath}`);
