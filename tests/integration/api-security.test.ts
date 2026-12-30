import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { clearDb } from "@/tests/fixtures/seed-test";

// 路由模块在收集阶段被导入；通过可变 state 控制登录态
const authState = {
  user: null as null | { id: number; username: string; name: string; role: string },
};
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: vi.fn(async () => authState.user),
    requireAdmin: vi.fn(async () => (authState.user?.role === "admin" ? authState.user : null)),
    getCurrentUser: vi.fn(async () => authState.user),
  };
});

// mock next/headers 的 cookies()：登录成功设置 cookie、logout 清除 cookie 等路径需要
const cookieJar = new Map<string, string>();
const setCalls: Array<[string, string, unknown]> = [];
vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string, opts?: unknown) => {
      setCalls.push([name, value, opts]);
      if (value) cookieJar.set(name, value);
      else cookieJar.delete(name);
    },
    get: (name: string) => {
      const value = cookieJar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    delete: (name: string) => cookieJar.delete(name),
  }),
}));
// 源库 data/bible.db 不入 git（CI 环境不存在）；本文件只验证鉴权与参数边界，mock 源库读取
vi.mock("@/lib/import-book", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/import-book")>();
  return {
    ...actual,
    getAllBookList: vi.fn(() => [{ id: 45, name: "罗马书", chapters: 16, imported: false }]),
    importBookIfNeeded: vi.fn(async () => true),
  };
});

import * as cardRoute from "@/app/api/card/route";
import * as annotationRoute from "@/app/api/annotation/route";
import * as bookImportRoute from "@/app/api/book/import/route";
import * as feedbackRoute from "@/app/api/feedback/route";
import * as checkinRoute from "@/app/api/checkin/route";
import * as loginRoute from "@/app/api/auth/login/route";
import * as logoutRoute from "@/app/api/auth/logout/route";
import { resetLoginRateLimits } from "@/lib/login-rate-limit";

const ALICE = { id: 1, username: "alice", name: "爱丽丝", role: "user" };
const ADMIN = { id: 9, username: "admin", name: "管理员", role: "admin" };

function jsonRequest(url: string, method: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function seed() {
  await clearDb();
  await prisma.user.createMany({
    data: [
      { id: 1, username: "alice", name: "爱丽丝", passwordHash: "x" },
      { id: 2, username: "bob", name: "鲍勃", passwordHash: "x" },
      { id: 9, username: "admin", name: "管理员", passwordHash: "x", role: "admin" },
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
  await prisma.card.createMany({
    data: [
      { id: 1, userId: 1, verseId: 101 },
      { id: 2, userId: 1, verseId: 102 },
      { id: 3, userId: 2, verseId: 101 },
    ],
  });
}

describe("API 安全与边界（/api/card）", () => {
  beforeEach(async () => {
    await seed();
    authState.user = ALICE;
  });

  it("遗留 PUT /api/card 已移除：路由模块不再导出 PUT", () => {
    expect("PUT" in cardRoute).toBe(false);
    expect((cardRoute as Record<string, unknown>).PUT).toBeUndefined();
  });

  it("POST ratings 超过 50 返回 400 且不写库", async () => {
    const ratings = Array.from({ length: 51 }, (_, i) => ({ cardId: i + 1, rating: 3 }));
    const res = await cardRoute.POST(jsonRequest("http://localhost/api/card", "POST", { ratings }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("50");
    const card = await prisma.card.findUniqueOrThrow({ where: { id: 1 } });
    expect(card.reps).toBe(0);
  });

  it("POST ratings 恰好 50 条不因长度被拒（走正常校验/事务），不存在的卡返回 404", async () => {
    const ratings = Array.from({ length: 50 }, (_, i) => ({ cardId: 1000 + i, rating: 3 }));
    const res = await cardRoute.POST(jsonRequest("http://localhost/api/card", "POST", { ratings }));
    // 通过长度校验，进入事务；卡片不存在 → 404（而不是 400 长度错误）
    expect(res.status).toBe(404);
  });

  it("POST 单卡 verseId 非正整数返回 400", async () => {
    for (const verseId of ["abc", 0, -1, 1.5, "101"]) {
      const res = await cardRoute.POST(
        jsonRequest("http://localhost/api/card", "POST", { verseId, rating: 3 })
      );
      expect(res.status).toBe(400);
    }
    const ok = await cardRoute.POST(
      jsonRequest("http://localhost/api/card", "POST", { verseId: 101, rating: 3 })
    );
    expect(ok.status).toBe(200);
  });

  it("POST 非法 JSON 返回 400", async () => {
    const res = await cardRoute.POST(
      new Request("http://localhost/api/card", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      })
    );
    expect(res.status).toBe(400);
  });

  it("GET verseId 非数字 / <=0 返回 400，合法正整数正常查询", async () => {
    for (const verseId of ["abc", "0", "-1", "1.5"]) {
      const res = await cardRoute.GET(new Request(`http://localhost/api/card?verseId=${verseId}`));
      expect(res.status).toBe(400);
    }
    const ok = await cardRoute.GET(new Request("http://localhost/api/card?verseId=101"));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.cards.map((c: { id: number }) => c.id)).toEqual([1]);
  });

  it("未登录返回 401", async () => {
    authState.user = null;
    const post = await cardRoute.POST(
      jsonRequest("http://localhost/api/card", "POST", { verseId: 101, rating: 3 })
    );
    expect(post.status).toBe(401);
    const get = await cardRoute.GET(new Request("http://localhost/api/card?verseId=101"));
    expect(get.status).toBe(401);
  });
});

describe("API 鉴权与参数边界（annotation / book import / feedback / checkin）", () => {
  beforeEach(async () => {
    await seed();
    authState.user = ALICE;
    resetLoginRateLimits();
  });

  it("/api/annotation 未登录 401；verseId=abc 400；合法 verseId 返回 200", async () => {
    authState.user = null;
    const unauth = await annotationRoute.GET(new Request("http://localhost/api/annotation?verseId=101"));
    expect(unauth.status).toBe(401);

    authState.user = ALICE;
    const bad = await annotationRoute.GET(new Request("http://localhost/api/annotation?verseId=abc"));
    expect(bad.status).toBe(400);
    const zero = await annotationRoute.GET(new Request("http://localhost/api/annotation?verseId=0"));
    expect(zero.status).toBe(400);
    const missing = await annotationRoute.GET(new Request("http://localhost/api/annotation"));
    expect(missing.status).toBe(400);

    const ok = await annotationRoute.GET(new Request("http://localhost/api/annotation?verseId=101"));
    expect(ok.status).toBe(200);
  });

  it("GET /api/book/import 未登录 401；登录用户返回书卷列表", async () => {
    authState.user = null;
    const unauth = await bookImportRoute.GET();
    expect(unauth.status).toBe(401);

    authState.user = ALICE;
    const ok = await bookImportRoute.GET();
    expect(ok.status).toBe(200);
    expect((await ok.json()).books.length).toBeGreaterThan(0);
  });

  it("POST /api/book/import bookId 非 1-66 整数返回 400", async () => {
    authState.user = ADMIN;
    for (const bookId of [0, -1, 67, 1.5, "1", null]) {
      const res = await bookImportRoute.POST(
        jsonRequest("http://localhost/api/book/import", "POST", { bookId })
      );
      expect(res.status).toBe(400);
    }
  });

  it("PATCH /api/feedback id 非安全正整数返回 400", async () => {
    authState.user = ADMIN;
    const feedback = await prisma.feedback.create({
      data: { userId: 1, type: "bug", content: "测试", status: "open" },
    });
    for (const id of ["abc", 0, -1, 1.5, null]) {
      const res = await feedbackRoute.PATCH(
        jsonRequest("http://localhost/api/feedback", "PATCH", { id, status: "resolved" })
      );
      expect(res.status).toBe(400);
    }
    const ok = await feedbackRoute.PATCH(
      jsonRequest("http://localhost/api/feedback", "PATCH", { id: feedback.id, status: "resolved" })
    );
    expect(ok.status).toBe(200);
  });

  it("POST /api/feedback content 非字符串/空白/超长返回 400；每用户每分钟最多 5 条", async () => {
    authState.user = ALICE;
    const nonString = await feedbackRoute.POST(
      jsonRequest("http://localhost/api/feedback", "POST", { type: "bug", content: 123 })
    );
    expect(nonString.status).toBe(400);
    const blank = await feedbackRoute.POST(
      jsonRequest("http://localhost/api/feedback", "POST", { type: "bug", content: "   " })
    );
    expect(blank.status).toBe(400);
    const tooLong = await feedbackRoute.POST(
      jsonRequest("http://localhost/api/feedback", "POST", { type: "bug", content: "x".repeat(2001) })
    );
    expect(tooLong.status).toBe(400);

    // 独立用户测限流，避免与前几个用例的计数耦合
    authState.user = { ...ALICE, id: 2, username: "bob" };
    for (let i = 0; i < 5; i++) {
      const res = await feedbackRoute.POST(
        jsonRequest("http://localhost/api/feedback", "POST", { type: "bug", content: `第 ${i} 条` })
      );
      expect(res.status).toBe(200);
    }
    const limited = await feedbackRoute.POST(
      jsonRequest("http://localhost/api/feedback", "POST", { type: "bug", content: "第六条" })
    );
    expect(limited.status).toBe(429);
  });

  it("POST /api/checkin 并发重复签到幂等（200 且只有一条当天记录）", async () => {
    authState.user = ALICE;
    const [r1, r2] = await Promise.all([checkinRoute.POST(), checkinRoute.POST()]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await prisma.checkin.count({ where: { userId: 1 } })).toBe(1);
  });
});

describe("登录限流与 Origin 校验", () => {
  beforeEach(async () => {
    await seed();
    resetLoginRateLimits();
    await prisma.user.update({
      where: { id: 1 },
      data: { passwordHash: (await import("@/lib/auth")).hashPassword("correct-horse") },
    });
  });
  afterEach(() => resetLoginRateLimits());

  it("同一 IP+用户名 连续失败超过上限返回 429 中文提示，不影响其他 key", async () => {
    const ip = "203.0.113.7";
    for (let i = 0; i < 20; i++) {
      const res = await loginRoute.POST(
        jsonRequest(
          "http://localhost/api/auth/login",
          "POST",
          { username: "alice", password: "wrong" },
          { "x-forwarded-for": ip, host: "localhost" }
        )
      );
      expect(res.status).toBe(401);
    }
    const blocked = await loginRoute.POST(
      jsonRequest(
        "http://localhost/api/auth/login",
        "POST",
        { username: "alice", password: "wrong" },
        { "x-forwarded-for": ip, host: "localhost" }
      )
    );
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).error).toBe("尝试次数过多，请稍后再试");

    // 其他 IP 不受影响
    const otherIp = await loginRoute.POST(
      jsonRequest(
        "http://localhost/api/auth/login",
        "POST",
        { username: "alice", password: "wrong" },
        { "x-forwarded-for": "198.51.100.2", host: "localhost" }
      )
    );
    expect(otherIp.status).toBe(401);
  });

  it("Origin 与 Host 不一致返回 403（login/logout）", async () => {
    const badLogin = await loginRoute.POST(
      jsonRequest(
        "http://localhost/api/auth/login",
        "POST",
        { username: "alice", password: "wrong" },
        { origin: "https://evil.example", host: "localhost" }
      )
    );
    expect(badLogin.status).toBe(403);
    const badLogout = await logoutRoute.POST(
      new Request("http://localhost/api/auth/logout", {
        method: "POST",
        headers: { origin: "https://evil.example", host: "localhost" },
      })
    );
    expect(badLogout.status).toBe(403);
  });

  it("同源 Origin（host 一致）放行；不带 Origin 的请求放行", async () => {
    const sameOrigin = await loginRoute.POST(
      jsonRequest(
        "http://localhost/api/auth/login",
        "POST",
        { username: "alice", password: "wrong" },
        { origin: "https://localhost", host: "localhost" }
      )
    );
    expect(sameOrigin.status).toBe(401);
    const noOrigin = await loginRoute.POST(
      jsonRequest("http://localhost/api/auth/login", "POST", { username: "alice", password: "wrong" })
    );
    expect(noOrigin.status).toBe(401);
  });

  it("失败未达上限时正确密码仍可登录，且登录成功后清零该 key 的失败计数", async () => {
    const ip = "192.0.2.55";
    const wrongCountBefore = 5;
    for (let i = 0; i < wrongCountBefore; i++) {
      const res = await loginRoute.POST(
        jsonRequest(
          "http://localhost/api/auth/login",
          "POST",
          { username: "alice", password: "wrong" },
          { "x-forwarded-for": ip, host: "localhost" }
        )
      );
      expect(res.status).toBe(401);
    }

    // 登录成功后设置 session cookie（httpOnly / sameSite / path=/）
    const ok = await loginRoute.POST(
      jsonRequest(
        "http://localhost/api/auth/login",
        "POST",
        { username: "alice", password: "correct-horse" },
        { "x-forwarded-for": ip, host: "localhost" }
      )
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).user.username).toBe("alice");
    const sessionCall = setCalls.find(([name]) => name === "logos_session");
    expect(sessionCall).toBeDefined();
    expect(sessionCall?.[1]).not.toBe("");
    expect(sessionCall?.[2]).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });

    // 清零后：该 key 重新有 20 次失败额度，第 21 次才 429
    for (let i = 0; i < 20; i++) {
      const res = await loginRoute.POST(
        jsonRequest(
          "http://localhost/api/auth/login",
          "POST",
          { username: "alice", password: "wrong" },
          { "x-forwarded-for": ip, host: "localhost" }
        )
      );
      expect(res.status).toBe(401);
    }
    const blocked = await loginRoute.POST(
      jsonRequest(
        "http://localhost/api/auth/login",
        "POST",
        { username: "alice", password: "wrong" },
        { "x-forwarded-for": ip, host: "localhost" }
      )
    );
    expect(blocked.status).toBe(429);
  });

  it("logout 清除 session：删除 DB session 并以 maxAge:0 且同属性清 cookie", async () => {
    resetLoginRateLimits();
    const ok = await loginRoute.POST(
      jsonRequest(
        "http://localhost/api/auth/login",
        "POST",
        { username: "alice", password: "correct-horse" },
        { "x-forwarded-for": "192.0.2.99", host: "localhost" }
      )
    );
    expect(ok.status).toBe(200);
    const token = cookieJar.get("logos_session");
    expect(token).toBeTruthy();
    expect(await prisma.session.count({ where: { token } })).toBe(1);

    const out = await logoutRoute.POST(
      new Request("http://localhost/api/auth/logout", {
        method: "POST",
        headers: { host: "localhost", origin: "http://localhost" },
      })
    );
    expect(out.status).toBe(200);
    expect(await prisma.session.count({ where: { token } })).toBe(0);
    const clearCall = setCalls[setCalls.length - 1];
    expect(clearCall[0]).toBe("logos_session");
    expect(clearCall[1]).toBe("");
    expect(clearCall[2]).toMatchObject({ maxAge: 0, path: "/", sameSite: "lax" });
  });


  it("合法 JSON 但缺字段返回 400；非 JSON 返回 400 而不是 500", async () => {
    const missing = await loginRoute.POST(
      jsonRequest("http://localhost/api/auth/login", "POST", { username: "alice" })
    );
    expect(missing.status).toBe(400);
    const broken = await loginRoute.POST(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{broken",
      })
    );
    expect(broken.status).toBe(400);
  });
});
