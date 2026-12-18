import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { clearDb } from "@/tests/fixtures/seed-test";
import { GET } from "@/app/api/stats/route";

vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(async () => ({ id: 1, username: "alice", name: "爱丽丝", role: "user" })),
}));

describe("GET /api/stats", () => {
  beforeEach(async () => {
    await clearDb();
    await prisma.user.createMany({
      data: [
        { id: 1, username: "alice", name: "爱丽丝", passwordHash: "x" },
        { id: 2, username: "bob", name: "鲍勃", passwordHash: "x" },
      ],
    });
    await prisma.book.create({ data: { id: 1, name: "测试卷", chapters: 1 } });
    await prisma.verse.createMany({
      data: [
        { id: 101, bookId: 1, chapter: 1, verse: 1, content: "第一节" },
        { id: 102, bookId: 1, chapter: 1, verse: 2, content: "第二节" },
        { id: 103, bookId: 1, chapter: 1, verse: 0, content: "篇首标题" },
      ],
    });
    await prisma.card.createMany({
      data: [
        { userId: 1, verseId: 101 },
        { userId: 2, verseId: 102 },
      ],
    });
    await prisma.checkin.createMany({
      data: [
        { userId: 1, date: "2026-12-18" },
        { userId: 2, date: "2026-12-18" },
      ],
    });
  });

  it("排除 verse=0，并按当前用户统计卡片与签到", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      verses: 2,
      cards: 1,
      checkins: 1,
    });
  });
});
