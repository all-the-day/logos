import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");

const CHECK_SCRIPT = resolve(process.cwd(), "deploy", "check-schema.py");

let dir: string;
let expectedSql: string;
let prodDbPath: string;

function runCheck(): number {
  try {
    execFileSync("python3", [CHECK_SCRIPT, prodDbPath, join(dir, "expected.sql")], {
      stdio: "pipe",
    });
    return 0;
  } catch (e) {
    return (e as { status?: number }).status ?? 1;
  }
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "logos-schema-gate-"));
  expectedSql = `
    CREATE TABLE "Book" ("id" INTEGER PRIMARY KEY, "name" TEXT NOT NULL);
    CREATE TABLE "Topic" ("id" INTEGER PRIMARY KEY, "slug" TEXT NOT NULL, "title" TEXT);
  `;
  writeFileSync(join(dir, "expected.sql"), expectedSql);
  prodDbPath = join(dir, "prod.db");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("deploy/check-schema.py 部署前 schema 门禁", () => {
  it("表与必要字段齐备时通过，允许生产库存在额外历史列", () => {
    const db = new DatabaseSync(prodDbPath);
    db.exec(`
      DROP TABLE IF EXISTS Book; DROP TABLE IF EXISTS Topic;
      CREATE TABLE "Book" ("id" INTEGER PRIMARY KEY, "name" TEXT NOT NULL, "legacy" TEXT);
      CREATE TABLE "Topic" ("id" INTEGER PRIMARY KEY, "slug" TEXT NOT NULL, "title" TEXT);
    `);
    db.close();
    expect(runCheck()).toBe(0);
  });

  it("缺少业务表时阻止部署（返回码 1）", () => {
    const db = new DatabaseSync(prodDbPath);
    db.exec("DROP TABLE IF EXISTS Topic;");
    db.close();
    expect(runCheck()).toBe(1);
  });

  it("表存在但缺少新加字段时阻止部署", () => {
    const db = new DatabaseSync(prodDbPath);
    db.exec("DROP TABLE IF EXISTS Topic; CREATE TABLE Topic (id INTEGER PRIMARY KEY, slug TEXT NOT NULL);");
    db.close();
    expect(runCheck()).toBe(1);
  });

  it("预期 DDL 文件为空时拒绝部署", () => {
    writeFileSync(join(dir, "expected.sql"), "   ");
    expect(runCheck()).toBe(1);
    writeFileSync(join(dir, "expected.sql"), expectedSql);
  });
});
