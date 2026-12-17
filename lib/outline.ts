/**
 * 背纲目（恢复本经文章节标题）的纯函数：标题解析、档位、分组、逐条比对。
 *
 * 不依赖 Prisma / React，便于单测。所有服务于「背什么、怎么分组、对错怎么算」的
 * 判断都收敛在这里，页面与 service 只做取数与编排。
 */
import { compareVerse, normalize, type DiffSegment } from "./compare";

/** 全角空格：原始纲目行用 U+3000 分隔「编号 / 标题 / 经节范围」 */
const SEP = "\u3000";

/** 经节范围尾段：要求范围符号两侧均有数字，兼容书卷缩写、全角数字、空格与逗号 */
const RANGE_RE = /^[^\n]*[0-9０-９一二三四五六七八九十百千零〇][^\n]*[～~][^\n]*[0-9０-９一二三四五六七八九十百千零〇][^\n]*$/;

/**
 * 编号 token：壹贰叁 / 一 / 十二 / 3 / a / ㈠ / （1） / 卷一。
 * 只认这些形态，避免把「以扫的后代」这类正文首段误判成编号。
 */
const NUM_TOKEN =
  /^(?:[壹贰叁肆伍陆柒捌玖拾]{1,3}|第?[一二三四五六七八九十百千零〇]{1,6}卷?|卷[一二三四五六七八九十]{1,3}|\d{1,3}|[a-z]|[㈠-㈩]|（\d{1,3}）)$/;

/** 比对前要抹掉的装饰字符：全角/半角破折号、连字线、波浪号 */
const DECOR_RE = /[\s─—－\-–—～~]/g;

export interface OutlineRow {
  id?: number;
  bookId?: number;
  chapter?: number;
  section?: number;
  level: number;
  seq: number;
  content: string;
}

export interface ParsedOutline {
  /** 编号，如「叁」「3」「a」；无编号时为空串 */
  numberLabel: string;
  /** 标题正文（要求默写的部分） */
  title: string;
  /** 经节范围，如「三21～五11」；无则为 null */
  rangeLabel: string | null;
}

/**
 * 解析一行纲目。
 *
 * 原始形态极不规则，实测三类：
 * 1. 标准三段式：「叁　称义　三21～五11」
 * 2. 续篇（整行被全角括号包住）：「（二　以撒的经历──续）」「（1）　神格的会议　26」
 * 3. 无编号：「（以扫的后代　三六1～43）」「卷一　第一至四十一篇」
 */
export function parseOutlineContent(content: string): ParsedOutline {
  const raw = content.trim();
  // 整行括号只表示「接上一条」，不是正文的一部分
  const wrapped = /^（(.+)）$/.exec(raw);
  const text = wrapped ? wrapped[1].trim() : raw;

  const parts = text.split(SEP).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return { numberLabel: "", title: text, rangeLabel: null };

  let numberLabel = "";
  let rest = parts;
  if (parts.length > 1 && NUM_TOKEN.test(parts[0])) {
    numberLabel = parts[0];
    rest = parts.slice(1);
  }

  let rangeLabel: string | null = null;
  if (rest.length > 1) {
    const last = rest[rest.length - 1];
    // 纯数字尾段（如「神格的会议　26」）也是节号，不是标题的一部分
    if (RANGE_RE.test(last) || /^\d{1,3}$/.test(last)) {
      rangeLabel = rest.pop() ?? null;
    }
  }

  return {
    numberLabel,
    title: rest.join(SEP) || text,
    rangeLabel,
  };
}

export interface OutlineTier {
  /** 档位序号，1 起。第 1 档永远是本卷最粗的一级 */
  tier: number;
  /** 该档对应的最大层级 */
  level: number;
  /** 该档包含的条目总数 */
  count: number;
}

/**
 * 按卷内实际存在的层级生成档位。
 *
 * 恢复本各卷起止层不同（撒母耳记下从 L2 起、列王记下从 L2 起、路得记只有 L1），
 * 所以档位按「卷内第几粗」而不是绝对 level 计算，保证任何一卷都有「第 1 档 = 主干」。
 */
export function buildTiers(levels: number[]): OutlineTier[] {
  const counts = new Map<number, number>();
  for (const level of levels) counts.set(level, (counts.get(level) ?? 0) + 1);
  return buildTiersFromCounts([...counts.entries()].map(([level, count]) => ({ level, count })));
}

/** 由「每层条目数」生成档位（count 为累计值：该档一共要背多少条） */
export function buildTiersFromCounts(counts: Array<{ level: number; count: number }>): OutlineTier[] {
  const sorted = [...counts].sort((a, b) => a.level - b.level);
  let accumulated = 0;
  return sorted.map((c, index) => {
    accumulated += c.count;
    return { tier: index + 1, level: c.level, count: accumulated };
  });
}

/** 取第 tier 档覆盖的条目（level ≤ 该档层级），保持文档顺序 */
export function selectTierRows<T extends OutlineRow>(rows: T[], tiers: OutlineTier[], tier: number): T[] {
  const target = tiers.find((t) => t.tier === tier);
  if (!target) return [];
  return rows.filter((r) => r.level <= target.level);
}

/** 单组条目上限：超过就按下一层再分，避免一次默写几十条 */
export const MAX_OUTLINE_GROUP = 16;

export interface OutlineGroup<T> {
  rows: T[];
  /** 分组路径（最粗条目标题），用于显示「叁 称义 › 一 界说」 */
  path: string[];
}

/**
 * 把一组纲目按层级切成分批背诵的组。
 *
 * 规则：
 * - 整组不超过上限 → 一次背完（这是「背主干」的常态：整卷大段一口气串下来）。
 * - 超了 → 按最粗一层切块，再贪心把相邻块合并到上限（切碎成每组 2 条没法用）。
 * - 某一块本身就超上限 → 对它的细目继续递归下分，父条目并入第一组。
 * - 没有更细层可分的（例如整卷只有一层）→ 按顺序平均切。
 *
 * 父条目并入第一组可能让该组比上限多 1，这是有意的：父条目本身也是要背的，
 * 不能为了凑数把它单独拎成一组。
 */
export function groupOutlineRows<T extends OutlineRow>(
  rows: T[],
  titleOf: (row: T) => string,
  maxSize: number = MAX_OUTLINE_GROUP,
  path: string[] = []
): OutlineGroup<T>[] {
  if (rows.length === 0) return [];
  if (rows.length <= maxSize) return [{ rows, path }];

  const minLevel = Math.min(...rows.map((r) => r.level));
  const hasDeeper = rows.some((r) => r.level > minLevel);

  if (!hasDeeper) {
    // 同一层没有可细分的结构：按顺序平均切成 ceil(n/maxSize) 段
    const chunkCount = Math.ceil(rows.length / maxSize);
    const size = Math.ceil(rows.length / chunkCount);
    const out: OutlineGroup<T>[] = [];
    for (let i = 0; i < rows.length; i += size) {
      out.push({ rows: rows.slice(i, i + size), path });
    }
    return out;
  }

  // 按最粗一层切块：每个最粗条目开启新块，更深的条目归入当前块
  const blocks: T[][] = [];
  for (const row of rows) {
    if (row.level === minLevel || blocks.length === 0) blocks.push([row]);
    else blocks[blocks.length - 1].push(row);
  }

  const out: OutlineGroup<T>[] = [];
  let pending: T[] = [];
  let pendingPath: string[] = path;

  const flush = () => {
    if (pending.length > 0) out.push({ rows: pending, path: pendingPath });
    pending = [];
  };

  for (const block of blocks) {
    const head = block[0];
    const nextPath = [...path, titleOf(head)];

    // 单块就超上限：合并没有意义，递归下分
    if (block.length > maxSize) {
      flush();
      const children = block.slice(1);
      if (children.length === 0) {
        out.push({ rows: block, path: nextPath });
        continue;
      }
      const sub = groupOutlineRows(children, titleOf, maxSize, nextPath);
      sub[0] = { ...sub[0], rows: [head, ...sub[0].rows] };
      out.push(...sub);
      continue;
    }

    // 相邻块贪心合并，避免切出一堆两三条的小组
    if (pending.length === 0) {
      pending = [...block];
      pendingPath = nextPath;
    } else if (pending.length + block.length <= maxSize) {
      pending = [...pending, ...block];
    } else {
      flush();
      pending = [...block];
      pendingPath = nextPath;
    }
  }
  flush();

  return out;
}

/** 抹掉标题里的装饰字符，只留可默写的字 */
export function stripOutlineDecor(text: string): string {
  return text.replace(DECOR_RE, "");
}

export interface OutlineLineDiff {
  /** 用户这一行的原文 */
  line: string;
  /** 该条目的标题正文（比对目标，已去装饰） */
  target: string;
  numberLabel: string;
  rangeLabel: string | null;
  segments: DiffSegment[];
  accuracy: number;
}

export interface OutlineComparison {
  lines: OutlineLineDiff[];
  /** 字数加权的整体准确率，与经文比对口径一致 */
  accuracy: number;
  /** 用户多写出来的行（条目数少于用户行数） */
  extraLines: string[];
}

/**
 * 逐条比对：第 i 行对第 i 条标题。
 *
 * 刻意不用「整段 LCS 后归属回各行」的做法——纲目顺序就是考点，逐行独立比对
 * 才能把「这两条写反了」如实标成两条都错，而不是靠字符位置蒙对一部分。
 */
export function compareOutlineSubmission(
  submitted: string,
  rows: OutlineRow[]
): OutlineComparison {
  const userLines = submitted
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const lines: OutlineLineDiff[] = [];
  let correct = 0;
  let total = 0;

  rows.forEach((row, i) => {
    const parsed = parseOutlineContent(row.content);
    const target = stripOutlineDecor(parsed.title);
    const line = userLines[i] ?? "";
    const result = compareVerse(stripOutlineDecor(line), target);
    // 计分只看 compareVerse 归一化（忽略标点/空白）后的结果：它内部的 accuracy 分母是
    // 忽略标点与空白后的目标长度，直接用 result.accuracy 做字数加权即可。旧实现用未归一化的
    // segments 数对字、分母却用含标点的 target.length，标题里的「，」「、」等会被算成
    // "漏字"，逐行全对整体也可能掉到 90% 以下。
    const normalizedTarget = normalize(target, true);
    const hit = result.accuracy * normalizedTarget.length;
    correct += hit;
    total += normalizedTarget.length;
    lines.push({
      line,
      target,
      numberLabel: parsed.numberLabel,
      rangeLabel: parsed.rangeLabel,
      segments: result.segments,
      accuracy: result.accuracy,
    });
  });

  return {
    lines,
    accuracy: total === 0 ? 1 : correct / total,
    extraLines: userLines.slice(rows.length),
  };
}
