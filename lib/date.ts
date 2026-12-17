export function getTodayString(): string {
  return getDateString(new Date());
}

export function getDateString(date: Date): string {
  // 用本地时间而非 UTC，避免北京时间凌晨 0-8 点取到昨天
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isWeekday(date: Date): boolean {
  return date.getDay() !== 0; // 0 = Sunday
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export function getTodayLabel(date: Date = new Date()): string {
  return `${WEEKDAYS[date.getDay()]} · ${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 本地时区当日零点（业务"一天"的起点，用于每日新卡配额 / 今日已完成统计） */
export function startOfLocalDay(date: Date = new Date()): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * 解析 API 边界传入的日期值（JSON 反序列化后可能是字符串/数字/Date）。
 * - null / undefined / 空串 → null
 * - 非法值（Invalid Date）→ null
 * - 合法值 → Date
 * DB 层只应接收本函数返回的合法 Date（或 null）。
 */
export function parseDateInput(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const d = new Date(value as string | number);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 校验 YYYY-MM-DD 的真实日历日期，不让 Date 将月末溢出值自动进位。 */
export function isValidDateString(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** 备份日期使用 ISO 字符串，兼容旧数字时间戳，拒绝非法类型与日历溢出。 */
export function parseBackupDateInput(value: unknown): Date | null {
  if (value instanceof Date || typeof value === "number") return parseDateInput(value);
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(value);
  if (!match || !isValidDateString(match[1])) return null;
  return parseDateInput(value);
}
