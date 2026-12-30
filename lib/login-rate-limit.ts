/**
 * 登录/通用接口的进程内滑动窗口限流。
 * 与 lib/asr/rate-limit.ts 同样的单进程内存策略（PM2 只跑一个 logos 进程，重启后清零可接受）。
 */

export const LOGIN_MAX_FAILURES = 20;
export const LOGIN_WINDOW_MS = 10 * 60 * 1000; // 10 分钟

const buckets = new Map<string, number[]>();

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
}

/**
 * 只读检查（不记录时间戳）：当前窗口内已拒绝的次数是否已达上限。
 * 用于「先检查 → 失败才记录」的登录失败限流；成功登录不会消耗配额。
 */
export function checkKeyRateLimit(
  key: string,
  max: number,
  windowMs: number,
  now: number = Date.now()
): RateLimitResult {
  const cutoff = now - windowMs;
  const timestamps = (buckets.get(key) ?? []).filter((t) => t > cutoff);
  if (timestamps.length >= max) {
    const oldest = timestamps[0];
    buckets.set(key, timestamps);
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
      remaining: 0,
    };
  }
  buckets.set(key, timestamps);
  return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, max - timestamps.length) };
}

/**
 * 滑动窗口计数：检查并记录一次命中（用于「每次成功提交都占配额」的接口，如反馈提交）。
 * 同一窗口内命中达到 max 后返回 allowed:false（不再记录）。
 */
export function consumeKeyRateLimit(
  key: string,
  max: number,
  windowMs: number,
  now: number = Date.now()
): RateLimitResult {
  const result = checkKeyRateLimit(key, max, windowMs, now);
  if (!result.allowed) return result;
  const cutoff = now - windowMs;
  const timestamps = (buckets.get(key) ?? []).filter((t) => t > cutoff);
  timestamps.push(now);
  buckets.set(key, timestamps);
  return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, max - timestamps.length) };
}

/** 记录一次失败尝试；返回记录后是否仍允许继续 */
export function recordKeyFailure(
  key: string,
  windowMs: number = LOGIN_WINDOW_MS,
  now: number = Date.now()
): void {
  const cutoff = now - windowMs;
  const timestamps = (buckets.get(key) ?? []).filter((t) => t > cutoff);
  timestamps.push(now);
  buckets.set(key, timestamps);
}

export function clearKey(key: string): void {
  buckets.delete(key);
}

/** 测试用：清空所有计数 */
export function resetLoginRateLimits(): void {
  buckets.clear();
}

/** 从请求头取客户端 IP（x-forwarded-for 第一个，fallback unknown） */
export function clientIpFromHeaders(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

/** 登录限流 key：IP + 用户名（大小写不敏感） */
export function loginRateLimitKey(request: Request, username: string): string {
  return `${clientIpFromHeaders(request.headers)}:${username.trim().toLowerCase()}`;
}

export function checkLoginRateLimit(
  request: Request,
  username: string,
  now: number = Date.now()
): RateLimitResult {
  return checkKeyRateLimit(loginRateLimitKey(request, username), LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS, now);
}

export function recordLoginFailure(
  request: Request,
  username: string,
  now: number = Date.now()
): void {
  recordKeyFailure(loginRateLimitKey(request, username), LOGIN_WINDOW_MS, now);
}

export function clearLoginFailures(request: Request, username: string): void {
  clearKey(loginRateLimitKey(request, username));
}

/**
 * 轻量 Origin 校验：若请求带了 Origin 头，其 host 必须与 Host 头一致；
 * 不带 Origin 的同源/curl 请求放行（兼容现有测试与工具）。
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("host") ?? request.headers.get("x-forwarded-host");
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === host.trim().toLowerCase();
  } catch {
    return false;
  }
}
