/**
 * 从 data/bible.db 导入经文到 prisma/dev.db（复用 import-book 的导入逻辑）
 * 用法：npx tsx prisma/seed.ts [书卷索引 ...]
 *   npx tsx prisma/seed.ts              # 默认导入默认书卷
 *   npx tsx prisma/seed.ts 45 46 47     # 导入指定书卷
 *
 * 无论是否指定书卷，都会先全量同步纲目（/outline 背纲目的数据源）：
 * 纲目覆盖全 66 卷、与经文导入互不依赖，且属于静态参考数据，重跑即重建。
 */
import { importBookIfNeeded, isBookImported } from "../lib/import-book";
import { syncAllOutlines } from "../lib/import-outline";

const DEFAULT_BOOKS = [45, 46, 47, 48, 49, 50, 51, 62];

async function main() {
  const args = process.argv.slice(2);
  const bookIndexes = args.length > 0
    ? args.map(Number).filter((n) => !isNaN(n))
    : DEFAULT_BOOKS;

  try {
    const outline = await syncAllOutlines();
    console.log(`Outlines synced: ${outline.books} books / ${outline.rows} rows.`);
  } catch (e) {
    // 纲目缺失不该阻断经文导入，但要显式告警（/outline 会空）
    console.error("Outline sync failed:", e instanceof Error ? e.message : e);
  }

  let imported = 0;
  for (const bookIndex of bookIndexes) {
    if (await isBookImported(bookIndex)) {
      console.log(`Book ${bookIndex} already imported, skipping.`);
      continue;
    }
    try {
      await importBookIfNeeded(bookIndex);
      imported++;
    } catch (e) {
      console.error(`Import ${bookIndex} failed:`, e instanceof Error ? e.message : e);
    }
  }

  console.log(`Done! Imported ${imported} books.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
