import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { clearDb, FIXED_NOW } from "@/tests/fixtures/seed-test";
import { POST } from "@/app/api/card/route";

vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(async () => ({ id: 1, username: "alice", name: "爱丽丝", role: "user" })),
}));

const DAY_MS = 86400000;

async function seed() {
  await clearDb();
  await prisma.user.create({ data: { id: 1, username: "alice", name: "爱丽丝", passwordHash: "x" } });
  await prisma.user.create({ data: { id: 2, username: "bob", name: "鲍勃", passwordHash: "x" } });
  await prisma.book.create({ data: { id: 1, name: "测试卷一", chapters: 1 } });
  await prisma.verse.createMany({
    data: [
      { id: 101, bookId: 1, chapter: 1, verse: 1, content: "经101" },
      { id: 102, bookId: 1, chapter: 1, verse: 2, content: "经102" },
      { id: 103, bookId: 1, chapter: 1, verse: 3, content: "经103" },
    ],
  });
}

async function createCard(userId: number, verseId: number, state = "new") {
  return prisma.card.create({
    data: {
      userId,
      verseId,
      state,
      due: new Date(FIXED_NOW.getTime() - DAY_MS),
      stability: 2,
      difficulty: 5,
      reps: state === "new" ? 0 : 3,
      lapses: 0,
    },
  });
}

function postCard(body: unknown) {
  return POST(
    new Request("http://localhost/api/card", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

async function getCard(id: number) {
  return prisma.card.findUniqueOrThrow({ where: { id } });
}

describe("POST /api/card 评分可靠性", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FIXED_NOW);
    await seed();
  });
  afterEach(async () => {
    vi.useRealTimers();
    await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS fail_card_102");
    vi.restoreAllMocks();
  });

  it("单节评分：新卡 reps+1 并写入 introducedAt，响应兼容 card/nextInterval", async () => {
    const card = await createCard(1, 101);

    const response = await postCard({ cardId: card.id, rating: 3 });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.card.id).toBe(card.id);
    expect(body.card.reps).toBe(1);
    expect(typeof body.nextInterval).toBe("number");

    const saved = await getCard(card.id);
    expect(saved.reps).toBe(1);
    expect(saved.state).toBe("learning");
    expect(saved.introducedAt).toEqual(FIXED_NOW);
  });

  it("单节评分：cardId 必须为正整数", async () => {
    const response = await postCard({ cardId: "abc", rating: 3 });
    expect(response.status).toBe(400);
    const negative = await postCard({ cardId: -1, rating: 3 });
    expect(negative.status).toBe(400);
  });

  it("批量评分（连背）：每卡仅 reps+1、保存 introducedAt，响应 cards 顺序不变", async () => {
    const c1 = await createCard(1, 101, "new");
    const c2 = await createCard(1, 102, "new");
    const c3 = await createCard(1, 103, "new");

    const response = await postCard({
      ratings: [
        { cardId: c1.id, rating: 3 },
        { cardId: c2.id, rating: 4 },
        { cardId: c3.id, rating: 3 },
      ],
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.cards.map((c: { id: number }) => c.id)).toEqual([c1.id, c2.id, c3.id]);

    for (const id of [c1.id, c2.id, c3.id]) {
      const saved = await getCard(id);
      expect(saved.reps).toBe(1);
      expect(saved.state).toBe("learning");
      expect(saved.introducedAt).toEqual(FIXED_NOW);
      expect(saved.lastReview).toEqual(FIXED_NOW);
    }
  });

  it("批量组含不存在卡片：整组 404 且不修改任何卡", async () => {
    const c1 = await createCard(1, 101);
    const missingId = 999999;

    const response = await postCard({
      ratings: [
        { cardId: c1.id, rating: 3 },
        { cardId: missingId, rating: 3 },
      ],
    });

    expect(response.status).toBe(404);
    const saved = await getCard(c1.id);
    expect(saved.reps).toBe(0);
    expect(saved.state).toBe("new");
    expect(saved.introducedAt).toBeNull();
  });

  it("批量组含非本人卡片：整组 404 且双方卡片都不变", async () => {
    const aliceCard = await createCard(1, 101);
    const bobCard = await createCard(2, 102);

    const response = await postCard({
      ratings: [
        { cardId: aliceCard.id, rating: 3 },
        { cardId: bobCard.id, rating: 3 },
      ],
    });

    expect(response.status).toBe(404);
    const savedAlice = await getCard(aliceCard.id);
    expect(savedAlice.reps).toBe(0);
    expect(savedAlice.state).toBe("new");
    expect(savedAlice.introducedAt).toBeNull();

    const savedBob = await getCard(bobCard.id);
    expect(savedBob.reps).toBe(0);
    expect(savedBob.state).toBe("new");
    expect(savedBob.introducedAt).toBeNull();
  });

  it("批量组重复卡片 ID：400 且完全不评分", async () => {
    const c1 = await createCard(1, 101);

    const response = await postCard({
      ratings: [
        { cardId: c1.id, rating: 3 },
        { cardId: c1.id, rating: 4 },
      ],
    });

    expect(response.status).toBe(400);
    const saved = await getCard(c1.id);
    expect(saved.reps).toBe(0);
    expect(saved.state).toBe("new");
  });

  it("批量第二张真实写入失败：第一张已写评分随事务回滚", async () => {
    const c1 = await createCard(1, 101);
    const c2 = await createCard(1, 102);

    // 真实 SQLite 触发器让第二张卡的 UPDATE 失败（覆盖 updateMany 与 findUnique 路径）
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER fail_card_102 BEFORE UPDATE ON Card WHEN OLD.id = ${c2.id} BEGIN SELECT RAISE(ABORT, 'injected failure'); END`
    );
    const failSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await postCard({
      ratings: [
        { cardId: c1.id, rating: 3 },
        { cardId: c2.id, rating: 3 },
      ],
    });

    expect(response.status).toBe(500);
    expect(failSpy).toHaveBeenCalled();

    const saved1 = await getCard(c1.id);
    expect(saved1.reps).toBe(0);
    expect(saved1.state).toBe("new");
    expect(saved1.introducedAt).toBeNull();
    expect(saved1.lastReview).toBeNull();

    const saved2 = await getCard(c2.id);
    expect(saved2.reps).toBe(0);
    expect(saved2.state).toBe("new");
    expect(saved2.introducedAt).toBeNull();
  });

  it("批量失败后可正常重试：移除故障后整组一次写入成功", async () => {
    const c1 = await createCard(1, 101);
    const c2 = await createCard(1, 102);

    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER fail_card_102 BEFORE UPDATE ON Card WHEN OLD.id = ${c2.id} BEGIN SELECT RAISE(ABORT, 'injected failure'); END`
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      (await postCard({ ratings: [{ cardId: c1.id, rating: 3 }, { cardId: c2.id, rating: 3 }] })).status
    ).toBe(500);

    await prisma.$executeRawUnsafe("DROP TRIGGER fail_card_102");
    const retry = await postCard({
      ratings: [
        { cardId: c1.id, rating: 3 },
        { cardId: c2.id, rating: 3 },
      ],
    });
    expect(retry.status).toBe(200);

    for (const id of [c1.id, c2.id]) {
      const saved = await getCard(id);
      expect(saved.reps).toBe(1);
      expect(saved.state).toBe("learning");
      expect(saved.introducedAt).toEqual(FIXED_NOW);
    }
  });
});
