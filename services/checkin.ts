import * as checkinDb from "@/db/checkin";
import { getTodayString } from "@/lib/date";
import { Prisma } from "@prisma/client";

export async function getCheckinStatus(userId: number) {
  const today = getTodayString();
  const checkin = await checkinDb.getCheckinByDate(today, userId);
  const streak = await checkinDb.getCheckinStreak(userId);
  return { checkedIn: !!checkin, streak };
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function doCheckin(userId: number) {
  const today = getTodayString();
  // 幂等：今天已签到则直接返回，避免唯一约束冲突
  const existing = await checkinDb.getCheckinByDate(today, userId);
  if (existing) return existing;

  try {
    return await checkinDb.createCheckin(userId, today);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // 并发重复签到（双标签页/连点）：撞 @@unique([userId, date]) 视为已签到，读回当天记录
    const raced = await checkinDb.getCheckinByDate(today, userId);
    if (raced) return raced;
    throw error;
  }
}
