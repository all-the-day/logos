/**
 * 自由练习的「跳过 → 回头重练」调度（纯函数，便于单测）。
 *
 * 用户可以把当前项先跳过、继续后面的项；跳过的项排到本轮末尾的附加区，
 * 等本轮所有项走完后再回头重练。跳过不写库、不计通过、不消耗首答。
 *
 * 行为约定：
 * - 只有非最后一项才能跳过（最后一项没有「后面」可去）
 * - 附加区（skip 发起时排到末尾的那些项）不提供跳过，避免无限追加
 * - 主轮走完后进入附加区；附加区走完会话才结束
 * - 主轮最后一项若通过且还有跳过的项：主按钮文案为「回头重练」，
 *   点它才进入附加区（与「下一组」同一条提交路径）；没有跳过项时照常结束
 */

export interface SkipPositions {
  /** 附加区：被跳过的任务下标，保持跳过顺序 */
  skipped: number[];
  /**
   * 当前位置：
   * - < mainCount 指向主轮
   * - >= mainCount 指向附加区（idx - mainCount 为附加区下标）
   * - >= mainCount + skipped.length 表示会话已结束
   */
  idx: number;
}

export function createPositions(): SkipPositions {
  return { skipped: [], idx: 0 };
}

export function positionTotal(mainCount: number, p: SkipPositions): number {
  return mainCount + p.skipped.length;
}

/** 当前位置对应的原始任务下标；已结束返回 undefined */
export function positionTaskIndex(mainCount: number, p: SkipPositions): number | undefined {
  if (p.idx < mainCount) return p.idx;
  const i = p.idx - mainCount;
  if (i < p.skipped.length) return p.skipped[i];
  return undefined;
}

/** 当前是否在附加区（回头重练已跳过的项） */
export function isSkippedPosition(mainCount: number, p: SkipPositions): boolean {
  return p.idx >= mainCount;
}

/** 当前位置之后是否还有项（附加区最后一项之后没有） */
export function hasAfter(mainCount: number, p: SkipPositions): boolean {
  return p.idx < positionTotal(mainCount, p) - 1;
}

/**
 * 当前项能否跳过：
 * - 附加区里的项不再跳过（否则可以无限追加）
 * - 主轮最后一项也不能跳：没有「后面」可去
 */
export function canSkipCurrent(mainCount: number, p: SkipPositions): boolean {
  if (isSkippedPosition(mainCount, p)) return false;
  return hasAfter(mainCount, p);
}

/**
 * 跳过当前项（仅主轮）：追加到附加区末尾，位置前进一步。
 * 不允许跳时原样返回（防御：调用方不得因此前进）。
 */
export function skipCurrent(mainCount: number, p: SkipPositions): SkipPositions {
  if (!canSkipCurrent(mainCount, p)) return p;
  return { skipped: [...p.skipped, p.idx], idx: p.idx + 1 };
}

/** 通过后前进一项；越界即结束（positionTaskIndex 返回 undefined） */
export function advance(mainCount: number, p: SkipPositions): SkipPositions {
  return { ...p, idx: p.idx + 1 };
}

export function isFinished(mainCount: number, p: SkipPositions): boolean {
  return p.idx >= positionTotal(mainCount, p);
}

/** 当前是否为主轮最后一项 */
export function isLastMain(mainCount: number, p: SkipPositions): boolean {
  return p.idx === mainCount - 1;
}

/** 还没重练的跳过项数量（主轮阶段 = 全部跳过项；附加区阶段 = 剩余） */
export function skippedRemaining(mainCount: number, p: SkipPositions): number {
  if (p.idx < mainCount) return p.skipped.length;
  return Math.max(0, p.skipped.length - (p.idx - mainCount));
}
