/**
 * 背纲目：档位与分批的唯一推导入口。
 *
 * 只读服务——背纲目不写库（不建卡片、不写 FSRS、不占每日配额），
 * 所以没有对应的 API Route，页面直接用 Server Component 调这里。
 */
import * as outlineDb from "@/db/outline";
import {
  buildTiersFromCounts,
  groupOutlineRows,
  parseOutlineContent,
  selectTierRows,
  type OutlineGroup,
  type OutlineTier,
  type ParsedOutline,
} from "@/lib/outline";

/** 目录页用的书卷档位摘要 */
export interface OutlineBookSummary {
  bookId: number;
  bookName: string;
  tiers: OutlineTier[];
}

/** 背诵用的条目（已解析标题，客户端可直接渲染与比对） */
export interface OutlineTask {
  seq: number;
  level: number;
  content: string;
  numberLabel: string;
  title: string;
  rangeLabel: string | null;
}

export interface OutlineGroupData {
  path: string[];
  rows: OutlineTask[];
}

export interface OutlineSession {
  bookId: number;
  bookName: string;
  tiers: OutlineTier[];
  tier: number;
  level: number;
  /** 该档条目总数 */
  total: number;
  groups: OutlineGroupData[];
}

export type OutlineSessionResult =
  | { ok: true; session: OutlineSession }
  | { ok: false; error: string };

function toTask(row: {
  seq: number;
  level: number;
  content: string;
}): OutlineTask & ParsedOutline {
  const parsed = parseOutlineContent(row.content);
  return {
    seq: row.seq,
    level: row.level,
    content: row.content,
    numberLabel: parsed.numberLabel,
    title: parsed.title,
    rangeLabel: parsed.rangeLabel,
  };
}

/** 全部纲目书卷（含档位）。书卷多但档位是聚合数据，几十 KB，一次下发让表单切换即时生效 */
export async function getOutlineBooks(): Promise<OutlineBookSummary[]> {
  const rows = await outlineDb.getOutlineCatalog();
  return rows.map((r) => ({
    bookId: r.bookId,
    bookName: r.bookName,
    tiers: buildTiersFromCounts(r.levels),
  }));
}

/**
 * 读取一次背纲目会话：某卷 × 某一档，切好分批。
 *
 * tier 越界时返回错误而不是静默取最后一档——档位是用户明确选的，
 * 猜一个会让"我明明选了第 3 档"变得无法解释。
 */
export async function getOutlineSession(
  bookId: number,
  tier: number
): Promise<OutlineSessionResult> {
  if (!Number.isInteger(bookId) || bookId <= 0) {
    return { ok: false, error: "书卷参数无效" };
  }

  const rows = await outlineDb.getOutlineRowsByBook(bookId);
  if (rows.length === 0) {
    return { ok: false, error: "没有找到该卷的纲目" };
  }

  const levelCounts = new Map<number, number>();
  for (const r of rows) levelCounts.set(r.level, (levelCounts.get(r.level) ?? 0) + 1);
  const tiers = buildTiersFromCounts(
    [...levelCounts.entries()].map(([level, count]) => ({ level, count }))
  );

  if (!Number.isInteger(tier) || tier < 1 || tier > tiers.length) {
    return { ok: false, error: "档位参数无效，请重新选择" };
  }

  const selected = selectTierRows(rows, tiers, tier).map(toTask);
  const groups: OutlineGroup<OutlineTask>[] = groupOutlineRows(
    selected,
    (row) => row.title
  );

  return {
    ok: true,
    session: {
      bookId,
      bookName: rows[0].bookName,
      tiers,
      tier,
      level: tiers[tier - 1].level,
      total: selected.length,
      groups: groups.map((g) => ({ path: g.path, rows: g.rows })),
    },
  };
}
