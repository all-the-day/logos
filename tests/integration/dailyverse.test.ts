import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { clearDb, ALICE_ID } from "../fixtures/seed-test";
import { getDailyVerse } from "@/lib/dailyverse";

/**
 * 每日金句：诗篇等书卷在恢复本里有 verse=0 的篇首标题，
 * 抽取时不得把篇首标题当成金句返回（否则签到后展示的是「篇首标题」）。
 *
 * 单独造最小数据并在 afterEach 清理自己造的数据，
 * 不依赖/不破坏其它测试文件（共享 test.db 且串行执行）。
 */
describe("getDailyVerse", () => {
  const BOOK_ID = 19; // 诗篇（真实书卷 id，便于复现；测试库里只造这一卷）

  afterEach(async () => {
    await clearDb();
  });

  async function seedPsalm() {
    await clearDb();
    await prisma.user.create({
      data: { id: ALICE_ID, username: "alice", name: "爱丽丝", passwordHash: "x" },
    });
    await prisma.book.create({ data: { id: BOOK_ID, name: "诗篇", chapters: 1 } });
    await prisma.verse.createMany({
      data: [
        // 篇首标题：verse = 0（必须被排除）
        { id: 19000, bookId: BOOK_ID, chapter: 1, verse: 0, content: "篇首标题-不可作为金句" },
        // 正文：1、2 节
        { id: 19001, bookId: BOOK_ID, chapter: 1, verse: 1, content: "第一节正文" },
        { id: 19002, bookId: BOOK_ID, chapter: 1, verse: 2, content: "第二节正文" },
      ],
    });
  }

  it("选中诗篇时不返回 verse=0 的篇首标题", async () => {
    await seedPsalm();

    // 扫过足够多的日期：若 verse=0 未被排除，31 天里必然有机会被抽中
    // （即使只抽到 1 次也失败）。这里用远超抽取概率的日期跨度。
    for (let i = 0; i < 400; i++) {
      const d = new Date(Date.UTC(2026, 0, 1) + i * 86400000);
      const dateStr = d.toISOString().slice(0, 10);
      const verse = await getDailyVerse(dateStr);
      expect(verse).not.toBeNull();
      expect(verse!.section).toBeGreaterThanOrEqual(1);
      expect(verse!.content).not.toBe("篇首标题-不可作为金句");
      expect(verse!.reference).toBe(`诗篇 1:${verse!.section}`);
    }
  });

  it("书卷只有篇首标题（无正文经节）时返回 null，而不是篇首标题", async () => {
    await clearDb();
    await prisma.book.create({ data: { id: BOOK_ID, name: "诗篇", chapters: 1 } });
    await prisma.verse.createMany({
      data: [{ id: 19000, bookId: BOOK_ID, chapter: 1, verse: 0, content: "篇首标题" }],
    });

    expect(await getDailyVerse("2026-08-07")).toBeNull();
  });
});
