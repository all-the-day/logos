/**
 * 中文经文 LCS 对比引擎
 */

export interface DiffSegment {
  tag: "correct" | "wrong" | "missing" | "extra";
  text?: string;
  original?: string;
  user?: string;
}

interface Opcode {
  tag: "equal" | "insert" | "delete";
  aIdx: number;
  bIdx: number;
}

function buildLCSMatrix(a: string, b: string): number[][] {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array(n + 1).fill(0)
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }
  return dp;
}

function backtrack(dp: number[][], a: string, b: string): Opcode[] {
  const ops: Opcode[] = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      ops.unshift({ tag: "equal", aIdx: i - 1, bIdx: j - 1 });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      ops.unshift({ tag: "insert", aIdx: i, bIdx: j - 1 });
      j--;
    } else {
      ops.unshift({ tag: "delete", aIdx: i - 1, bIdx: j });
      i--;
    }
  }
  return ops;
}

function mergeOps(ops: Opcode[], a: string, b: string): DiffSegment[] {
  const segments: DiffSegment[] = [];
  let i = 0;
  while (i < ops.length) {
    const tag = ops[i].tag;
    if (tag === "equal") {
      let end = i;
      while (end < ops.length && ops[end].tag === "equal") end++;
      segments.push({
        tag: "correct",
        text: ops.slice(i, end).map((op) => a[op.aIdx]).join(""),
      });
      i = end;
    } else if (tag === "delete") {
      let end = i;
      while (end < ops.length && ops[end].tag === "delete") end++;
      const original = ops.slice(i, end).map((op) => a[op.aIdx]).join("");
      if (end < ops.length && ops[end].tag === "insert") {
        let insertEnd = end;
        while (insertEnd < ops.length && ops[insertEnd].tag === "insert") insertEnd++;
        const userText = ops.slice(end, insertEnd).map((op) => b[op.bIdx]).join("");
        segments.push({ tag: "wrong", original, user: userText });
        i = insertEnd;
      } else {
        segments.push({ tag: "missing", text: original });
        i = end;
      }
    } else {
      let end = i;
      while (end < ops.length && ops[end].tag === "insert") end++;
      const userText = ops.slice(i, end).map((op) => b[op.bIdx]).join("");
      if (end < ops.length && ops[end].tag === "delete") {
        let delEnd = end;
        while (delEnd < ops.length && ops[delEnd].tag === "delete") delEnd++;
        const original = ops.slice(end, delEnd).map((op) => a[op.aIdx]).join("");
        segments.push({ tag: "wrong", original, user: userText });
        i = delEnd;
      } else {
        segments.push({ tag: "extra", text: userText });
        i = end;
      }
    }
  }
  return segments;
}

export function normalize(text: string, ignorePunctuation = false): string {
  let t = text.replace(/\s+/g, "");
  if (ignorePunctuation) {
    t = t.replace(/[，,。.；;：:、！!？?""''（）()《》【】\[\]]/g, "");
  }
  return t;
}

export interface CompareResult {
  segments: DiffSegment[];
  accuracy: number;
}

/** 连背按节拆分的比对结果 */
export interface VerseLineDiff {
  segments: DiffSegment[];
  accuracy: number;
}

/**
 * 连背按节拆分比对结果：先对整段做一次 LCS，再把每个目标字符归属回它所在的节，
 * 逐节重建"用户在这一节写了什么"，最后逐节比对。
 * 整段准确率仍以 compareVerse 为准，这里只用于展示（一眼看出漏的是哪一节）。
 */
export function compareVerseLines(
  userInput: string,
  lines: string[],
  ignorePunctuation: boolean = true
): VerseLineDiff[] {
  const normalizedLines = lines.map((line) => normalize(line, ignorePunctuation));
  const target = normalizedLines.join("");
  if (!target) return lines.map(() => ({ segments: [], accuracy: 1 }));

  // owner[i] = 第 i 个目标字符属于第几节
  const owner: number[] = [];
  normalizedLines.forEach((line, lineIdx) => {
    for (let k = 0; k < line.length; k++) owner.push(lineIdx);
  });

  const userPortions = lines.map(() => "");
  const u = normalize(userInput, ignorePunctuation);
  if (u) {
    const dp = buildLCSMatrix(target, u);
    const ops = backtrack(dp, target, u);
    for (const op of ops) {
      if (op.tag === "equal") {
        userPortions[owner[op.aIdx]] += u[op.bIdx];
      } else if (op.tag === "insert") {
        // 多出来的字归属插入点所在的节（末尾则归最后一节）
        const lineIdx = op.aIdx < owner.length ? owner[op.aIdx] : lines.length - 1;
        userPortions[lineIdx] += u[op.bIdx];
      }
    }
  }

  return lines.map((line, i) => {
    const result = compareVerse(userPortions[i], line, ignorePunctuation);
    return { segments: result.segments, accuracy: result.accuracy };
  });
}

/**
 * 比对经文，返回分段差异与准确率。
 * 默认忽略标点与空白差异——中文标点（、，；。：）和英文逗号句号混用是常态。
 */
export function compareVerse(
  userInput: string,
  original: string,
  ignorePunctuation: boolean = true
): CompareResult {
  const u = normalize(userInput, ignorePunctuation);
  const o = normalize(original, ignorePunctuation);
  if (!o) {
    return u
      ? { segments: [{ tag: "extra", text: u }], accuracy: 0 }
      : { segments: [], accuracy: 1.0 };
  }
  if (!u) return { segments: [{ tag: "missing", text: o }], accuracy: 0 };

  const dp = buildLCSMatrix(o, u);
  const ops = backtrack(dp, o, u);
  const segments = mergeOps(ops, o, u);
  const correctCount = ops.filter((op) => op.tag === "equal").length;
  const accuracy = o.length > 0 ? correctCount / o.length : 1.0;
  return { segments, accuracy };
}

export function generateFillBlanks(
  text: string,
  density: number = 0.33
): {
  display: string;
  blanks: string[];
} {
  const chars: string[] = [];
  for (const ch of text) {
    if (ch.trim()) chars.push(ch);
  }
  if (chars.length === 0) return { display: text, blanks: [] };

  // density=0.5 → 挖 1/2；0.33 → 1/3；0.2 → 1/5；0.1 → 1/10
  const step = density > 0 ? Math.max(1, Math.round(1 / density)) : 1;
  const startOffset = Math.max(0, step - 1);

  const blankCharIndices = new Set<number>();
  for (let i = startOffset; i < chars.length; i += step) {
    blankCharIndices.add(i);
  }
  // 短经节也至少挖一字，避免填空态直接展示完整原文
  if (chars.length > 0 && blankCharIndices.size === 0) {
    blankCharIndices.add(chars.length - 1);
  }

  const blanks: string[] = [];
  let display = "";
  let charIdx = 0;

  for (const ch of text) {
    if (!ch.trim()) {
      display += ch;
    } else if (blankCharIndices.has(charIdx)) {
      display += "___";
      blanks.push(ch);
      charIdx++;
    } else {
      display += ch;
      charIdx++;
    }
  }

  return { display, blanks };
}

/**
 * 根据卡片稳定性与状态返回填空密度。
 * - 未学（new）：0.1（极轻提示，几乎不挖）
 * - 学习中（< 5 天）：0.2
 * - 复习期（5-20 天）：0.33
 * - 已掌握（≥ 21 天）：0.5（深挖）
 */
export function densityForStability(
  stability: number,
  state: string
): number {
  if (state === "new") return 0.1;
  if (stability >= 21) return 0.5;
  if (stability >= 5) return 0.33;
  if (stability >= 1) return 0.2;
  return 0.1;
}
