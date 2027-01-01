import { describe, it, expect } from "vitest";
import {
  advance,
  canSkipCurrent,
  createPositions,
  hasAfter,
  isFinished,
  isLastMain,
  isSkippedPosition,
  positionTaskIndex,
  positionTotal,
  skipCurrent,
  skippedRemaining,
} from "@/lib/skip-queue";

describe("lib/skip-queue 跳过 → 回头重练调度", () => {
  it("初始位置指向主轮第一项，未结束时总长度为任务数", () => {
    const p = createPositions();
    expect(positionTaskIndex(3, p)).toBe(0);
    expect(positionTotal(3, p)).toBe(3);
    expect(isFinished(3, p)).toBe(false);
    expect(isLastMain(3, p)).toBe(false);
    expect(isSkippedPosition(3, p)).toBe(false);
  });

  it("跳过当前项：追加到附加区末尾，位置前进一步，仍停在主轮", () => {
    let p = createPositions();
    // 主轮 [0,1,2]：跳过 0 → 停在 1
    p = skipCurrent(3, p);
    expect(p.skipped).toEqual([0]);
    expect(p.idx).toBe(1);
    expect(positionTaskIndex(3, p)).toBe(1);
    expect(positionTotal(3, p)).toBe(4);
    expect(skippedRemaining(3, p)).toBe(1);

    // 再跳过 1 → 停在 2
    p = skipCurrent(3, p);
    expect(p.skipped).toEqual([0, 1]);
    expect(positionTaskIndex(3, p)).toBe(2);
    expect(isLastMain(3, p)).toBe(true);
    expect(skippedRemaining(3, p)).toBe(2);
  });

  it("主轮最后一项后面还有附加区时也可跳过；附加区一律不能跳过", () => {
    let p = createPositions();
    p = skipCurrent(3, p); // 停在 1
    p = skipCurrent(3, p); // 停在 2（主轮最后一项）
    // 主轮最后一项后面还有附加区（跳过 0/1），所以仍可跳过 → 附加区 [0,1,2]
    expect(canSkipCurrent(3, p)).toBe(true);
    expect(hasAfter(3, p)).toBe(true);
    p = skipCurrent(3, p);
    expect(p.skipped).toEqual([0, 1, 2]);
    expect(positionTaskIndex(3, p)).toBe(0); // 直接进入附加区
    expect(isSkippedPosition(3, p)).toBe(true);

    // 没有跳过项时，主轮最后一项之后没有后续，不能跳过
    const plain = { skipped: [], idx: 2 };
    expect(canSkipCurrent(3, plain)).toBe(false);
    expect(hasAfter(3, plain)).toBe(false);

    // 附加区不能跳过（避免无限追加）
    expect(canSkipCurrent(3, p)).toBe(false);
    expect(hasAfter(3, p)).toBe(true);
    p = advance(3, p);
    expect(positionTaskIndex(3, p)).toBe(1);
    expect(hasAfter(3, p)).toBe(true);
    expect(canSkipCurrent(3, p)).toBe(false);
    p = advance(3, p);
    expect(positionTaskIndex(3, p)).toBe(2);
    expect(hasAfter(3, p)).toBe(false);
    expect(canSkipCurrent(3, p)).toBe(false);
    expect(skippedRemaining(3, p)).toBe(1);
  });

  it("附加区全部重练完才结束", () => {
    let p = createPositions();
    p = skipCurrent(3, p); // 跳过 0
    p = advance(3, p); // 1 通过
    p = advance(3, p); // 2 通过 → 附加区 0
    expect(isFinished(3, p)).toBe(false);
    p = advance(3, p); // 0 重练通过 → 越界结束
    expect(isFinished(3, p)).toBe(true);
    expect(positionTaskIndex(3, p)).toBeUndefined();
    expect(skippedRemaining(3, p)).toBe(0);
  });

  it("没有跳过项时主轮最后一项通过即结束（advance 越界）", () => {
    let p = createPositions();
    p = advance(3, p);
    p = advance(3, p);
    expect(isLastMain(3, p)).toBe(true);
    expect(hasAfter(3, p)).toBe(false);
    p = advance(3, p);
    expect(isFinished(3, p)).toBe(true);
    expect(positionTaskIndex(3, p)).toBeUndefined();
  });

  it("跳过的项保持跳过顺序，不改变主轮顺序", () => {
    // 主轮 4 项 [0,1,2,3]：跳过 1 再跳过 2 → 附加区 [1,2]（按跳过的先后）
    let p = createPositions();
    p = advance(4, p); // 到 1
    p = skipCurrent(4, p); // 跳过 1 → 到 2
    p = skipCurrent(4, p); // 跳过 2 → 到 3
    expect(p.skipped).toEqual([1, 2]);
    expect(positionTaskIndex(4, p)).toBe(3);
    p = advance(4, p); // 主轮走完 → 附加区 1
    expect(positionTaskIndex(4, p)).toBe(1);
    p = advance(4, p);
    expect(positionTaskIndex(4, p)).toBe(2);
    p = advance(4, p);
    expect(isFinished(4, p)).toBe(true);
  });

  it("不允许跳过时返回原对象（防御：不会让位置前进）", () => {
    const p = createPositions();
    const last = { skipped: [], idx: 2 };
    const blocked = skipCurrent(3, last);
    expect(blocked).toBe(last);
    expect(skipCurrent(1, p)).toBe(p);
  });

  it("单项会话不能跳过，通过后即结束", () => {
    const p = createPositions();
    expect(canSkipCurrent(1, p)).toBe(false);
    expect(hasAfter(1, p)).toBe(false);
    expect(isFinished(1, advance(1, p))).toBe(true);
  });
});
