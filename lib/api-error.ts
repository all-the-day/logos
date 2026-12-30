/**
 * 统一 API 错误收敛工具。
 *
 * 约定：
 * - 业务层主动抛出的 `ApiError` 可以带安全文案与状态码，原样回传客户端；
 * - Prisma 已知业务错误码（唯一约束冲突等）映射为固定提示，不盲目透传；
 * - 其它未知异常只在服务端 console.error 记录，客户端统一收到 fallback 文案，
 *   绝不把 error.message 原文回传（可能包含 SQL、路径或其它内部信息）。
 */
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

/** 业务错误：message 必须是可安全展示给客户端的中文提示 */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

type PrismaErrorShape = {
  code: string;
};

function asPrismaError(error: unknown): PrismaErrorShape | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return { code: error.code };
  }
  return null;
}

function mapPrismaError(error: PrismaErrorShape): { status: number; message: string } {
  switch (error.code) {
    case "P2002":
      return { status: 409, message: "数据已存在，请勿重复提交" };
    case "P2025":
      return { status: 404, message: "目标数据不存在" };
    default:
      return { status: 500, message: "" };
  }
}

/**
 * 将未知异常收敛为 JSON 响应。fallback 为客户端可见的兜底文案。
 * 注意：不要在日志中打印请求体（可能含密码等敏感内容）。
 */
export function handleApiError(error: unknown, fallback: string): NextResponse {
  if (error instanceof ApiError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  const prismaError = asPrismaError(error);
  if (prismaError) {
    const mapped = mapPrismaError(prismaError);
    if (mapped.status !== 500) {
      return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    }
  }

  console.error(`[api] ${fallback}`, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

/** 解析 JSON 请求体（空体/非法 JSON 抛出 400 ApiError） */
export function parseJsonBody<T = Record<string, unknown>>(text: string): T {
  if (!text) throw new ApiError(400, "请求体为空");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiError(400, "请求参数格式不正确");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ApiError(400, "请求参数不正确");
  }
  return body as T;
}
