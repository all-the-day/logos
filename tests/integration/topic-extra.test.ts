import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "@/lib/prisma";
import { clearDb, ALICE_ID } from "../fixtures/seed-test";
import { startTopic } from "@/services/topic";
import { rateCard } from "@/services/card";
import { getTodayTasks } from "@/services/learn";
import { syncAllTopics } from "@/lib/import-topic";

const mockRequireUser = vi.fn();
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, requireUser: (...args: unknown[]) => mockRequireUser(...args) };
});

import { POST as postTopics } from "@/app/api/topics/route";

// 源库 data/bible.db 不入 git（CI 环境不存在）；mock importBookIfNeeded 模拟真实导入器对 tx 的写入
vi.mock("@/lib/import-book", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/import-book")>();
  return {
    ...actual,
    importBookIfNeeded: vi.fn(async (bookIndex: number, outerTx?: import("@prisma/client").Prisma.TransactionClient) => {
      const client = outerTx ?? prisma;
      const exists = await client.book.count({ where: { id: bookIndex } });
      if (exists > 0) return false;
      await client.book.create({ data: { id: bookIndex, name: `模拟书卷${bookIndex}`, chapters: 28 } });
      await client.verse.createMany({
        data: [
          { id: bookIndex * 100000 + 1001, bookId: bookIndex, chapter: 1, verse: 1, content: "第一节" },
          { id: bookIndex * 100000 + 1002, bookId: bookIndex, chapter: 1, verse: 2, content: "第二节" },
        ],
      });
      return true;
    }),
  };
});

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost:3000/api/topics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("主题背经补充边界与集成", () => {
  beforeEach(async () => {
    await clearDb();
    mockRequireUser.mockReset();
    mockRequireUser.mockResolvedValue({ id: ALICE_ID, username: "alice", name: "爱丽丝", role: "user" });
  });
  afterEach(clearDb);

  it("POST /api/topics：未登录 401、非法 slug 400、未知主题 404、正常补卡 200", async () => {
    mockRequireUser.mockResolvedValueOnce(null);
    expect((await postTopics(jsonRequest({ slug: "gospel" }))).status).toBe(401);

    for (const bad of [
      null,
      { slug: "" },
      { slug: "   " },
      { slug: 123 },
      { slug: "Bad Slug" },
      { slug: "a".repeat(65) },
      "not-json",
    ]) {
      const res = await postTopics(jsonRequest(bad));
      expect(res.status).toBe(400);
    }

    await prisma.topic.create({
      data: { slug: "known", series: "s", name: "n", summary: "m", position: 1 },
    });
    // 主题在目录表中但还没有经节 → 404
    expect((await postTopics(jsonRequest({ slug: "empty" }))).status).toBe(404);
    expect((await postTopics(jsonRequest({ slug: "known" }))).status).toBe(404);
  });

  it("POST /api/topics：合法主题补卡成功且幂等", async () => {
    await prisma.user.create({
      data: { id: ALICE_ID, username: "alice", name: "爱丽丝", passwordHash: "x" },
    });
    await prisma.book.create({ data: { id: 45, name: "罗马书", chapters: 1 } });
    const verse = await prisma.verse.create({
      data: { id: 4501016, bookId: 45, chapter: 1, verse: 16, content: "我不以福音为耻" },
    });
    const topic = await prisma.topic.create({
      data: { slug: "gospel", series: "s", name: "福音", summary: "m", position: 1 },
    });
    await prisma.topicVerse.create({ data: { topicId: topic.id, verseId: verse.id, position: 1 } });

    const r1 = await postTopics(jsonRequest({ slug: "gospel" }));
    expect(r1.status).toBe(200);
    expect(await r1.json()).toMatchObject({ slug: "gospel", count: 1, created: 1 });
    const r2 = await postTopics(jsonRequest({ slug: " gospel " }));
    expect(await r2.json()).toMatchObject({ slug: "gospel", created: 0 });
  });

  it("口径一致：主题评分首次学会计划书卷新卡会写入 introducedAt 并计入当日新卡额度（与自由练习一致）", async () => {
    await prisma.user.create({
      data: { id: ALICE_ID, username: "alice", name: "爱丽丝", passwordHash: "x" },
    });
    await prisma.book.create({ data: { id: 45, name: "罗马书", chapters: 1 } });
    await prisma.verse.createMany({
      data: [15, 16, 17].map((v) => ({
        id: 4500000 + v,
        bookId: 45,
        chapter: 1,
        verse: v,
        content: `经文${v}`,
      })),
    });
    // 计划每日 2 节新卡
    await prisma.plan.create({
      data: { userId: ALICE_ID, bookId: 45, versesPerDay: 2, status: "active" },
    });
    await prisma.card.createMany({
      data: [15, 16, 17].map((n) => ({
        userId: ALICE_ID,
        verseId: 4500000 + n,
        state: "new",
      })),
    });
    const topic = await prisma.topic.create({
      data: { slug: "gospel", series: "s", name: "福音", summary: "m", position: 1 },
    });
    await prisma.topicVerse.create({
      data: { topicId: topic.id, verseId: 4500015, position: 1 },
    });

    // 从主题入口补卡前其实卡已存在；模拟主题入口首次学 1:15（也计入配额）
    await prisma.card.deleteMany({ where: { userId: ALICE_ID, verseId: 4500015 } });
    await startTopic(ALICE_ID, "gospel");
    const topicCard = await prisma.card.findFirstOrThrow({
      where: { userId: ALICE_ID, verseId: 4500015 },
    });
    await rateCard(ALICE_ID, topicCard.id, 3);

    const today = await getTodayTasks(ALICE_ID);
    // 配额 2 - 已在主题中学会 1 = 1 张剩余新卡（自动引入）
    expect(today.tasks.filter((t) => t.cardState === "new")).toHaveLength(1);
  });

  it("主题导入：任一引用不存在或篇首标题时整事务回滚（含按需导入的书卷与已有主题目录）", async () => {
    await prisma.user.create({
      data: { id: ALICE_ID, username: "alice", name: "爱丽丝", passwordHash: "x" },
    });
    await prisma.book.create({ data: { id: 45, name: "罗马书", chapters: 16 } });
    await prisma.verse.createMany({
      data: [
        { id: 4501000, bookId: 45, chapter: 1, verse: 0, content: "篇首标题" },
        { id: 4501016, bookId: 45, chapter: 1, verse: 16, content: "我不以福音为耻" },
      ],
    });
    const keep = await prisma.topic.create({
      data: { slug: "keep", series: "原系列", name: "原有", summary: "保留", position: 1 },
    });
    await prisma.topicVerse.create({
      data: { topicId: keep.id, verseId: 4501016, position: 1 },
    });

    const dir = mkdtempSync(join(tmpdir(), "logos-topics-test-"));
    try {
      // 场景 1：前半部分引用新书卷（使徒行传 bookId=44，尚未导入），后半部分引用不存在经节 → 全部回滚
      writeFileSync(
        join(dir, "bad.json"),
        JSON.stringify({
          series: "新系列",
          topics: [
            { slug: "acts-a", name: "徒1", summary: "s", position: 1, verses: [{ bookId: 44, chapter: 1, from: 1, to: 2 }] },
            { slug: "bad-ref", name: "坏", summary: "s", position: 2, verses: [{ bookId: 45, chapter: 99, from: 1, to: 1 }] },
          ],
        })
      );
      await expect(syncAllTopics(dir)).rejects.toThrow(/经节不存在/);
      // 原有主题目录完好、新书卷未被导入
      expect(await prisma.topic.findMany({ select: { slug: true } })).toEqual([{ slug: "keep" }]);
      expect(await prisma.book.findUnique({ where: { id: 44 } })).toBeNull();

      // 场景 2：引用 verse = 0 的篇首标题（from=0）→ 纯函数正整数校验直接拒绝且目录不变
      writeFileSync(
        join(dir, "bad.json"),
        JSON.stringify({
          series: "新系列",
          topics: [
            { slug: "zero-ref", name: "篇首", summary: "s", position: 1, verses: [{ bookId: 45, chapter: 1, from: 0, to: 0 }] },
          ],
        })
      );
      await expect(syncAllTopics(dir)).rejects.toThrow(/正整数|篇首标题/);
      expect(await prisma.topic.findMany({ select: { slug: true } })).toEqual([{ slug: "keep" }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
