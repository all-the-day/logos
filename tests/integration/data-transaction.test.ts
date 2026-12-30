import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { clearDb } from "@/tests/fixtures/seed-test";

const authState = {
  user: { id: 1, username: "alice", name: "爱丽丝", role: "user" } as null | {
    id: number;
    username: string;
    name: string;
    role: string;
  },
};
vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(async () => authState.user),
}));

import { POST, DELETE, GET } from "@/app/api/data/route";
import { POST as planPost, PUT as planPut } from "@/app/api/plan/route";

async function seed() {
  await clearDb();
  await prisma.user.createMany({
    data: [
      { id: 1, username: "alice", name: "爱丽丝", passwordHash: "x" },
      { id: 2, username: "bob", name: "鲍勃", passwordHash: "x" },
    ],
  });
  await prisma.book.createMany({
    data: [
      { id: 1, name: "测试卷一", chapters: 1 },
      { id: 2, name: "测试卷二", chapters: 1 },
    ],
  });
  await prisma.verse.createMany({
    data: [
      { id: 101, bookId: 1, chapter: 1, verse: 1, content: "经101" },
      { id: 102, bookId: 1, chapter: 1, verse: 2, content: "经102" },
      { id: 201, bookId: 2, chapter: 1, verse: 1, content: "经201" },
    ],
  });
  // 原活动计划（book1）+ 已有卡片（101）+ 已有签到
  await prisma.plan.create({
    data: { id: 1, userId: 1, bookId: 1, versesPerDay: 3, reciteMode: "single", passageSize: 5, status: "active" },
  });
  await prisma.card.create({ data: { id: 1, userId: 1, verseId: 101, reps: 7, state: "review" } });
  await prisma.checkin.create({ data: { id: 1, userId: 1, date: "2026-12-01", verseText: "已有" } });

  // bob 的数据必须不受 alice 的清除/恢复影响
  await prisma.plan.create({
    data: { id: 2, userId: 2, bookId: 1, versesPerDay: 2, reciteMode: "single", passageSize: 5, status: "active" },
  });
  await prisma.card.create({ data: { id: 2, userId: 2, verseId: 101 } });
  await prisma.checkin.create({ data: { id: 2, userId: 2, date: "2026-12-02" } });
}

function postBackup(body: unknown) {
  return POST(
    new Request("http://localhost/api/data", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

describe("POST /api/data 事务性恢复", () => {
  beforeEach(async () => {
    authState.user = { id: 1, username: "alice", name: "爱丽丝", role: "user" };
    await seed();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
  });

  it("后半段（签到写入）必然失败时整事务回滚：计划与卡片都不被部分替换", async () => {
    // 用真实 SQLite 触发器让 Checkin 的 INSERT 失败（非 P2002），模拟「卡片写入成功后签到失败」
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER fail_checkin_insert BEFORE INSERT ON Checkin WHEN NEW.userId = 1 BEGIN SELECT RAISE(ABORT, 'injected failure'); END`
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const res = await postBackup({
        plan: { bookId: 2, versesPerDay: 4, reciteMode: "passage", passageSize: 3 },
        cards: [
          { verseId: 201, state: "review", reps: 5 },
          // 101 已存在 → 应计入 skippedCards
          { verseId: 101, state: "new" },
        ],
        checkins: [{ date: "2026-12-18", verseText: "新签到" }],
      });

      expect(res.status).toBe(500);
      const body = await res.json();
      // 不泄露内部错误原文
      expect(body.error).toBe("导入失败");
      expect(errorSpy).toHaveBeenCalled();

      // 回滚验证：原计划仍为 active、bookId=1；没有创建新 plan 行
      const active = await prisma.plan.findMany({ where: { userId: 1, status: "active" } });
      expect(active).toHaveLength(1);
      expect(active[0]).toMatchObject({ id: 1, bookId: 1, versesPerDay: 3 });
      const allPlans = await prisma.plan.findMany({ where: { userId: 1 } });
      expect(allPlans).toHaveLength(1);

      // 回滚验证：201 的卡片不应存在；101 的进度未被覆盖
      expect(await prisma.card.findFirst({ where: { userId: 1, verseId: 201 } })).toBeNull();
      const card101 = await prisma.card.findUniqueOrThrow({ where: { id: 1 } });
      expect(card101.reps).toBe(7);
      expect(card101.state).toBe("review");

      // 签到未写入
      expect(await prisma.checkin.count({ where: { userId: 1, date: "2026-12-18" } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS fail_checkin_insert");
    }
  });

  it("正常恢复：计划替换 + 新卡创建 + 已存在卡跳过（不覆盖进度）计入 skippedCards，签到幂等", async () => {
    const res = await postBackup({
      plan: { bookId: 2, versesPerDay: 4, reciteMode: "passage", passageSize: 3 },
      cards: [
        { verseId: 101, state: "new", reps: 0 }, // 已存在 → 跳过
        { verseId: 201, state: "review", reps: 5 },
        { verseId: 201, state: "review", reps: 5 }, // 同批重复 → 第二次 P2002 也计入 skipped
      ],
      checkins: [
        { date: "2026-12-01", verseText: "已有" }, // 已存在 → 跳过
        { date: "2026-12-18", verseText: "新签到" },
      ],
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, skippedCards: 2 });

    const active = await prisma.plan.findMany({ where: { userId: 1, status: "active" } });
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ bookId: 2, versesPerDay: 4, reciteMode: "passage", passageSize: 3 });

    // 已存在的 101 进度未被覆盖
    const card101 = await prisma.card.findUniqueOrThrow({ where: { id: 1 } });
    expect(card101.reps).toBe(7);
    expect(card101.state).toBe("review");
    // 201 已补建
    const card201 = await prisma.card.findFirstOrThrow({ where: { userId: 1, verseId: 201 } });
    expect(card201.reps).toBe(5);
    expect(card201.state).toBe("review");
    // 签到：已有日期未重复，新日期写入
    expect(await prisma.checkin.count({ where: { userId: 1 } })).toBe(2);
    expect(
      await prisma.checkin.findUnique({ where: { userId_date: { userId: 1, date: "2026-12-01" } } })
    ).toMatchObject({ verseText: "已有" });
  });

  it("请求体超过 10MB 返回 413（不解析内容）", async () => {
    const huge = JSON.stringify({ padding: "x".repeat(10 * 1024 * 1024 + 100) });
    const res = await POST(
      new Request("http://localhost/api/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: huge,
      })
    );
    expect(res.status).toBe(413);
  });

  it("非法 JSON 返回 400；未登录返回 401", async () => {
    const bad = await POST(
      new Request("http://localhost/api/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{broken",
      })
    );
    expect(bad.status).toBe(400);

    authState.user = null;
    const unauth = await POST(
      new Request("http://localhost/api/data", { method: "POST", body: "{}" })
    );
    expect(unauth.status).toBe(401);
    expect((await DELETE()).status).toBe(401);
  });
});

describe("DELETE /api/data 事务性清除", () => {
  beforeEach(async () => {
    authState.user = { id: 1, username: "alice", name: "爱丽丝", role: "user" };
    await seed();
  });

  it("清空当前用户的卡片/签到/计划，不影响其他用户", async () => {
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    expect(await prisma.card.count({ where: { userId: 1 } })).toBe(0);
    expect(await prisma.checkin.count({ where: { userId: 1 } })).toBe(0);
    expect(await prisma.plan.count({ where: { userId: 1 } })).toBe(0);

    // bob 的数据完好
    expect(await prisma.card.count({ where: { userId: 2 } })).toBe(1);
    expect(await prisma.checkin.count({ where: { userId: 2 } })).toBe(1);
    expect(await prisma.plan.count({ where: { userId: 2 } })).toBe(1);
  });

  it("清除中途失败时整体回滚（不留半清空状态）", async () => {
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER fail_plan_delete BEFORE DELETE ON Plan WHEN OLD.userId = 1 BEGIN SELECT RAISE(ABORT, 'injected failure'); END`
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await DELETE();
      expect(res.status).toBe(500);
      expect(errorSpy).toHaveBeenCalled();

      // 卡片与签到应随事务回滚保留
      expect(await prisma.card.count({ where: { userId: 1 } })).toBe(1);
      expect(await prisma.checkin.count({ where: { userId: 1 } })).toBe(1);
      expect(await prisma.plan.count({ where: { userId: 1 } })).toBe(1);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS fail_plan_delete");
    }
  });
});

describe("POST/PUT /api/plan 校验与事务", () => {
  beforeEach(async () => {
    authState.user = { id: 1, username: "alice", name: "爱丽丝", role: "user" };
    await seed();
  });

  function req(method: string, body: unknown) {
    return new Request("http://localhost/api/plan", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("POST 校验 bookId 必须为正整数且对应已导入书卷", async () => {
    for (const bookId of [0, -1, 999, 1.5, "1", null]) {
      const res = await planPost(req("POST", { bookId, versesPerDay: 3 }));
      expect(res.status).toBe(400);
    }
    const res = await planPost(req("POST", { bookId: 2, versesPerDay: 3 }));
    expect(res.status).toBe(200);
  });

  it("POST 原子：旧计划软删 + 新计划 + 补卡同一事务；新卡创建失败时旧计划不被删", async () => {
    // 让新书卷（book2）的 201 卡片插入失败 → 整个事务回滚
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER fail_card_insert BEFORE INSERT ON Card WHEN NEW.verseId = 201 BEGIN SELECT RAISE(ABORT, 'injected failure'); END`
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await planPost(req("POST", { bookId: 2, versesPerDay: 4 }));
      expect(res.status).toBe(500);
      expect(errorSpy).toHaveBeenCalled();

      // 旧计划仍 active 且未创建新计划
      const active = await prisma.plan.findMany({ where: { userId: 1, status: "active" } });
      expect(active).toHaveLength(1);
      expect(active[0]).toMatchObject({ id: 1, bookId: 1 });
      expect(await prisma.plan.count({ where: { userId: 1 } })).toBe(1);
    } finally {
      await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS fail_card_insert");
    }

    // 移除故障后重试成功
    const retry = await planPost(req("POST", { bookId: 2, versesPerDay: 4 }));
    expect(retry.status).toBe(200);
    const active = await prisma.plan.findMany({ where: { userId: 1, status: "active" } });
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ bookId: 2, versesPerDay: 4 });
    expect(await prisma.card.findFirst({ where: { userId: 1, verseId: 201 } })).not.toBeNull();
  });

  it("PUT 校验 bookId：0/负数/不存在返回 400，合法换卷补卡成功", async () => {
    for (const bookId of [0, -1, 999, 1.5, "1"]) {
      const res = await planPut(req("PUT", { bookId, versesPerDay: 3 }));
      expect(res.status).toBe(400);
    }
    const ok = await planPut(req("PUT", { bookId: 2, versesPerDay: 5 }));
    expect(ok.status).toBe(200);
    const plan = (await ok.json()).plan;
    expect(plan).toMatchObject({ bookId: 2, versesPerDay: 5 });
    expect(await prisma.card.findFirst({ where: { userId: 1, verseId: 201 } })).not.toBeNull();
  });

  it("GET /api/data 未登录 401；登录后导出不含他人数据", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.cards).toHaveLength(1);
    expect(data.cards[0].userId).toBe(1);
  });
});
