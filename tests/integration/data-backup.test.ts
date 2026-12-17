import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { clearDb } from "@/tests/fixtures/seed-test";
import { POST } from "@/app/api/data/route";

vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(async () => ({ id: 1, username: "alice", name: "爱丽丝", role: "user" })),
}));

async function seed() {
  await clearDb();
  await prisma.user.create({
    data: { id: 1, username: "alice", name: "爱丽丝", passwordHash: "x" },
  });
  await prisma.book.createMany({
    data: [
      { id: 1, name: "测试卷一", chapters: 1 },
      { id: 2, name: "测试卷二", chapters: 1 },
    ],
  });
  await prisma.verse.create({
    data: { id: 101, bookId: 1, chapter: 1, verse: 1, content: "测试经文" },
  });
  await prisma.plan.create({
    data: {
      id: 1,
      userId: 1,
      bookId: 1,
      versesPerDay: 3,
      reciteMode: "single",
      passageSize: 5,
      status: "active",
    },
  });
}

async function importBackup(data: unknown) {
  return POST(
    new Request("http://localhost/api/data", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
  );
}

describe("数据备份恢复语义", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-18T04:00:00.000Z"));
    await seed();
  });
  afterEach(() => vi.useRealTimers());

  it("恢复连背计划设置、FSRS 间隔字段与 introducedAt 配额时间", async () => {
    const introducedAt = "2026-12-18T02:00:00.000Z";
    const lastReview = "2026-12-17T20:00:00.000Z";
    const due = "2026-12-19T20:00:00.000Z";
    const response = await importBackup({
      plan: { bookId: 2, versesPerDay: 4, reciteMode: "passage", passageSize: 3 },
      cards: [
        {
          verseId: 101,
          stability: 7,
          difficulty: 4,
          elapsedDays: 2,
          scheduledDays: 5,
          reps: 3,
          lapses: 1,
          state: "review",
          lastReview,
          due,
          introducedAt,
        },
      ],
      checkins: [],
    });

    expect(response.status).toBe(200);
    const plan = await prisma.plan.findFirst({ where: { userId: 1, status: "active" } });
    expect(plan).toMatchObject({ bookId: 2, versesPerDay: 4, reciteMode: "passage", passageSize: 3 });

    const card = await prisma.card.findUniqueOrThrow({ where: { userId_verseId: { userId: 1, verseId: 101 } } });
    expect(card).toMatchObject({
      stability: 7,
      difficulty: 4,
      elapsedDays: 2,
      scheduledDays: 5,
      reps: 3,
      lapses: 1,
      state: "review",
    });
    expect(card.lastReview?.toISOString()).toBe(lastReview);
    expect(card.due.toISOString()).toBe(due);
    expect(card.introducedAt?.toISOString()).toBe(introducedAt);
  });

  it("备份引用未导入的经文时拒绝恢复，并保留原活动计划", async () => {
    const response = await importBackup({
      plan: { bookId: 2, versesPerDay: 4, reciteMode: "single", passageSize: 5 },
      cards: [{ verseId: 999, state: "review" }],
      checkins: [],
    });

    expect(response.status).toBe(400);
    const originalPlan = await prisma.plan.findFirst({ where: { userId: 1, status: "active" } });
    expect(originalPlan).toMatchObject({ bookId: 1, versesPerDay: 3, reciteMode: "single" });
    expect(await prisma.card.count({ where: { userId: 1 } })).toBe(0);
  });

  it("无效签到日历日期在写入前拒绝，并保留原活动计划与签到", async () => {
    const response = await importBackup({
      plan: { bookId: 2, versesPerDay: 4 },
      cards: [],
      checkins: [{ date: "2026-02-30", verseText: "无效日期" }],
    });

    expect(response.status).toBe(400);
    const originalPlan = await prisma.plan.findFirst({ where: { userId: 1, status: "active" } });
    expect(originalPlan).toMatchObject({ bookId: 1, versesPerDay: 3 });
    expect(await prisma.checkin.count({ where: { userId: 1 } })).toBe(0);
  });

  it("无效卡片日期在写入前拒绝，并保留原活动计划", async () => {
    const response = await importBackup({
      plan: { bookId: 2, versesPerDay: 4 },
      cards: [{ verseId: 101, reps: 1, due: "2026-02-30T00:00:00.000Z" }],
      checkins: [],
    });

    expect(response.status).toBe(400);
    const originalPlan = await prisma.plan.findFirst({ where: { userId: 1, status: "active" } });
    expect(originalPlan).toMatchObject({ bookId: 1, versesPerDay: 3 });
    expect(await prisma.card.count({ where: { userId: 1 } })).toBe(0);
  });

  it("非整数、负数或超出 32 位范围的 FSRS 整数字段在写入前拒绝", async () => {
    for (const invalidFields of [
      { reps: 1.5 },
      { elapsedDays: -1 },
      { scheduledDays: 2147483648 },
    ]) {
      const response = await importBackup({
        plan: { bookId: 2, versesPerDay: 4 },
        cards: [{ verseId: 101, ...invalidFields }],
        checkins: [],
      });
      expect(response.status).toBe(400);
      expect(await prisma.card.count({ where: { userId: 1 } })).toBe(0);
      const originalPlan = await prisma.plan.findFirst({ where: { userId: 1, status: "active" } });
      expect(originalPlan).toMatchObject({ bookId: 1, versesPerDay: 3 });
    }
  });

  it("非法计划配额在写入前拒绝，不会先删除当前计划", async () => {
    const response = await importBackup({
      plan: { bookId: 2, versesPerDay: "invalid" },
      cards: [],
      checkins: [],
    });

    expect(response.status).toBe(400);
    const originalPlan = await prisma.plan.findFirst({ where: { userId: 1, status: "active" } });
    expect(originalPlan).toMatchObject({ bookId: 1, versesPerDay: 3 });
  });
});
