import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { prisma } from "@/lib/prisma";
import { clearDb, ALICE_ID, BOB_ID } from "../fixtures/seed-test";
import {
  getTopicCatalog,
  getTopicDetail,
  getTopicTasks,
  startTopic,
} from "@/services/topic";

/** 主题夹具：两卷经文 + 两个主题（跨书卷编排），alice 已有部分卡片 */
async function seedTopics() {
  await clearDb();
  await prisma.user.create({ data: { id: ALICE_ID, username: "alice", name: "爱丽丝", passwordHash: "x" } });
  await prisma.user.create({ data: { id: BOB_ID, username: "bob", name: "鲍勃", passwordHash: "x" } });
  await prisma.book.create({ data: { id: 45, name: "罗马书", chapters: 1 } });
  await prisma.book.create({ data: { id: 50, name: "腓立比书", chapters: 1 } });
  await prisma.verse.createMany({
    data: [
      { id: 4501016, bookId: 45, chapter: 1, verse: 16, content: "我不以福音为耻" },
      { id: 4501017, bookId: 45, chapter: 1, verse: 17, content: "神的义在这福音上" },
      { id: 4501015, bookId: 45, chapter: 1, verse: 15, content: "预备好传福音" },
      { id: 5001012, bookId: 50, chapter: 1, verse: 12, content: "更是为着福音的进展" },
    ],
  });

  // 主题顺序故意不按章节：腓立比 1:12 → 罗马 1:16-17 → 罗马 1:15（确认按 position 而非 chapter 排序）
  const gospel = await prisma.topic.create({
    data: { slug: "gospel", series: "信仰基要", name: "福音", summary: "认识福音", position: 1 },
  });
  await prisma.topicVerse.createMany({
    data: [
      { topicId: gospel.id, verseId: 5001012, position: 1 },
      { topicId: gospel.id, verseId: 4501016, position: 2 },
      { topicId: gospel.id, verseId: 4501017, position: 3 },
      { topicId: gospel.id, verseId: 4501015, position: 4 },
    ],
  });
  const faith = await prisma.topic.create({
    data: { slug: "faith", series: "信仰基要", name: "信心", summary: "认识信心", position: 2 },
  });
  await prisma.topicVerse.create({
    data: { topicId: faith.id, verseId: 4501017, position: 1 },
  });

  // alice 已在自由练习里学过罗马 1:16（复习态）与 1:17（learning）
  await prisma.card.createMany({
    data: [
      { userId: ALICE_ID, verseId: 4501016, state: "review", due: new Date("2026-08-07T00:00:00.000Z"), stability: 2, difficulty: 5, reps: 2 },
      { userId: ALICE_ID, verseId: 4501017, state: "learning", due: new Date("2026-08-07T00:00:00.000Z"), stability: 2, difficulty: 5, reps: 1 },
      // bob 的卡片互不影响
      { userId: BOB_ID, verseId: 4501015, state: "learning", due: new Date("2026-08-07T00:00:00.000Z"), stability: 2, difficulty: 5, reps: 1 },
    ],
  });
  return { gospel, faith };
}

describe("主题背经 service", () => {
  beforeEach(() => seedTopics());
  afterEach(clearDb);

  it("目录按系列分组，已学数只统计自己的非 new 卡", async () => {
    const groups = await getTopicCatalog(ALICE_ID);
    expect(groups).toHaveLength(1);
    expect(groups[0].series).toBe("信仰基要");
    expect(groups[0].topics.map((t) => t.slug)).toEqual(["gospel", "faith"]);
    const gospel = groups[0].topics[0];
    expect(gospel.verseCount).toBe(4);
    expect(gospel.learnedCount).toBe(2); // 4501016 review + 4501017 learning
    // 同一节在 faith 主题也显示已学（共享 Card）
    expect(groups[0].topics[1].learnedCount).toBe(1);
  });

  it("详情按主题编排顺序列出逐节状态", async () => {
    const detail = await getTopicDetail(ALICE_ID, "gospel");
    expect(detail?.verseCount).toBe(4);
    expect(detail?.learnedCount).toBe(2);
    expect(detail?.verses.map((v) => v.reference)).toEqual([
      "腓立比书 1:12",
      "罗马书 1:16",
      "罗马书 1:17",
      "罗马书 1:15",
    ]);
    expect(detail?.verses.map((v) => v.state)).toEqual(["new", "mastered", "learning", "new"]);
  });

  it("startTopic 幂等补建缺失卡片：已有卡片不重置，重复调用不重复建卡", async () => {
    const first = await startTopic(ALICE_ID, "gospel");
    expect(first).toMatchObject({ ok: true, count: 4, created: 2 }); // 缺 4501015/5001012 两张
    const card = await prisma.card.findFirst({ where: { userId: ALICE_ID, verseId: 4501016 } });
    expect(card?.state).toBe("review"); // 已学卡不被重置

    const second = await startTopic(ALICE_ID, "gospel");
    expect(second).toMatchObject({ ok: true, created: 0 });
    expect(await prisma.card.count({ where: { userId: ALICE_ID } })).toBe(4);
  });

  it("未知主题返回 404", async () => {
    expect(await startTopic(ALICE_ID, "nope")).toMatchObject({ ok: false, status: 404 });
    expect(await getTopicDetail(ALICE_ID, "nope")).toBeNull();
    expect(await getTopicTasks(ALICE_ID, "nope")).toMatchObject({ ok: false, status: 404 });
  });

  it("getTopicTasks 按主题 position 顺序返回（跨书卷不按章节重排）", async () => {
    await startTopic(ALICE_ID, "gospel");
    const result = await getTopicTasks(ALICE_ID, "gospel");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tasks.map((t) => t.id)).toEqual([5001012, 4501016, 4501017, 4501015]);
    expect(result.tasks.map((t) => t.bookName)).toEqual(["腓立比书", "罗马书", "罗马书", "罗马书"]);
    expect(result.tasks.map((t) => t.cardState)).toEqual(["new", "review", "learning", "new"]);
  });

  it("卡片缺失（清空数据后打开旧链接）返回 409", async () => {
    const result = await getTopicTasks(ALICE_ID, "gospel"); // 还没 startTopic，缺 2 张卡
    expect(result).toMatchObject({ ok: false, status: 409 });
  });

  it("同一节属于两个主题时共用同一张 Card", async () => {
    await startTopic(ALICE_ID, "gospel");
    await startTopic(ALICE_ID, "faith");
    const cards = await prisma.card.findMany({
      where: { userId: ALICE_ID, verseId: 4501017 },
    });
    expect(cards).toHaveLength(1);
    const faithTasks = await getTopicTasks(ALICE_ID, "faith");
    expect(faithTasks.ok && faithTasks.tasks[0].cardId).toBe(cards[0].id);
  });
});
