"use client";

export interface ProgressCounts {
  mastered: number;
  learning: number;
  newCount: number;
  total: number;
}

/** 三色进度条本体（绿=已掌握 / 橙=学习中 / 蓝=新） */
export default function ProgressBar({
  mastered,
  learning,
  newCount,
  total,
}: ProgressCounts) {
  if (total === 0) return null;

  const masteredPct = (mastered / total) * 100;
  const learningPct = (learning / total) * 100;
  const newPct = (newCount / total) * 100;

  return (
    <div
      role="img"
      aria-label={`已掌握 ${mastered} 节，学习中 ${learning} 节，新的 ${newCount} 节，共 ${total} 节`}
      className="flex h-3 w-full rounded-full overflow-hidden bg-muted"
    >
      {masteredPct > 0 && (
        <div
          className="bg-green-500 transition-all"
          style={{ width: `${masteredPct}%` }}
        />
      )}
      {learningPct > 0 && (
        <div
          className="bg-orange-400 transition-all"
          style={{ width: `${learningPct}%` }}
        />
      )}
      {newPct > 0 && (
        <div
          className="bg-blue-200 transition-all"
          style={{ width: `${newPct}%` }}
        />
      )}
    </div>
  );
}

/**
 * 进度图例：三色圆点 + 数量。
 *
 * compact 用于放在书卷卡标题右侧——手机宽度有限，缩到 11px 并收紧间距，
 * 三项之和即全书节数，所以不必再单独显示「已学 X/总数」。
 */
export function ProgressLegend({
  mastered,
  learning,
  newCount,
  compact = false,
}: Omit<ProgressCounts, "total"> & { compact?: boolean }) {
  const dot = compact ? "w-1.5 h-1.5" : "w-2 h-2";
  const item = compact
    ? "flex items-center gap-1 whitespace-nowrap"
    : "flex items-center gap-1";

  return (
    <div
      role="group"
      className={
        compact
          ? "flex items-center gap-2 text-[11px] text-muted-foreground"
          : "flex justify-between text-xs text-muted-foreground"
      }
      aria-label={`已掌握 ${mastered}，学习中 ${learning}，新 ${newCount}`}
    >
      <span className={item}>
        <span className={`${dot} rounded-full bg-green-500 inline-block`} />
        已掌握 {mastered}
      </span>
      <span className={item}>
        <span className={`${dot} rounded-full bg-orange-400 inline-block`} />
        学习中 {learning}
      </span>
      <span className={item}>
        <span className={`${dot} rounded-full bg-blue-200 inline-block`} />
        新 {newCount}
      </span>
    </div>
  );
}
