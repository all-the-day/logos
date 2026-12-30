#!/usr/bin/env python3
"""部署前 schema 门禁：比对生产 SQLite 数据库与本次发布预期结构。

预期结构文件（schema-expected.sql）由 CI 用 `prisma db push` 建全新临时库后导出 sqlite_master SQL，
只包含 Prisma 业务表（排除 sqlite_* 系统表）。

检查规则（保守、防「代码先上线、表/列没建导致线上 500」）：
- 预期中的每张业务表必须存在于生产库；
- 预期中的每个字段（列名）必须存在于生产对应表中；
- 不检查多余表/多余列（向后兼容的旧列允许存在），也不比对索引名细节（避免误报）。

用法：
  python3 check-schema.py <生产 dev.db 路径> <schema-expected.sql 路径>
返回码：0 通过；1 不一致或读取失败。
"""
import sqlite3
import sys


def parse_expected(sql_text: str) -> dict[str, set[str]]:
    conn = sqlite3.connect(":memory:")
    try:
        conn.executescript(sql_text)
        rows = conn.execute(
            "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
        expected: dict[str, set[str]] = {}
        for name, create_sql in rows:
            # 用 PRAGMA table_info 从预期库读真实列名（不手写解析器，稳妥处理引号/默认值）
            escaped = name.replace('"', '""')
            cols = conn.execute(f'PRAGMA table_info("{escaped}")').fetchall()
            expected[name] = {c[1] for c in cols}
        return expected
    finally:
        conn.close()


def main() -> int:
    if len(sys.argv) != 3:
        print("用法: python3 check-schema.py <prod.db> <schema-expected.sql>", file=sys.stderr)
        return 1

    db_path, expected_path = sys.argv[1], sys.argv[2]
    with open(expected_path, encoding="utf-8") as f:
        sql_text = f.read()
    if not sql_text.strip():
        print("schema-expected.sql 为空，拒绝部署", file=sys.stderr)
        return 1

    expected = parse_expected(sql_text)
    if not expected:
        print("未解析到任何预期表，拒绝部署", file=sys.stderr)
        return 1

    # 只读方式打开生产库，绝不写入
    prod = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        actual_tables = {
            r[0]: r[1]
            for r in prod.execute(
                "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        }
        problems: list[str] = []
        for table, cols in sorted(expected.items()):
            if table not in actual_tables:
                problems.append(f"缺少表 {table}")
                continue
            escaped = table.replace('"', '""')
            actual_cols = {c[1] for c in prod.execute(f'PRAGMA table_info("{escaped}")').fetchall()}
            missing_cols = sorted(cols - actual_cols)
            if missing_cols:
                problems.append(f"表 {table} 缺少字段: {', '.join(missing_cols)}")
    finally:
        prod.close()

    if problems:
        print("❌ 生产数据库 schema 与本次发布代码不匹配，已阻止切换版本（线上仍在运行旧版本）：", file=sys.stderr)
        for p in problems:
            print(f"   - {p}", file=sys.stderr)
        print(
            "请先备份生产库，按 deploy/README.md 执行 schema 同步（prisma db push 与所需静态数据导入）后重新部署。",
            file=sys.stderr,
        )
        return 1

    print(f"✅ Schema 门禁通过：{len(expected)} 张表的表结构与必要字段在生产库中均已就绪。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
