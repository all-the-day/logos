import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export async function getActivePlan(userId: number, tx?: Prisma.TransactionClient) {
  const client = tx ?? prisma;
  return client.plan.findFirst({ where: { userId, status: "active" } });
}

export async function createPlan(
  userId: number,
  bookId: number,
  versesPerDay: number,
  reciteMode: "single" | "passage" = "single",
  passageSize = 5,
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  return client.plan.create({
    data: { userId, bookId, versesPerDay, reciteMode, passageSize },
  });
}

/**
 * 在事务内软删当前 active 计划并创建新计划（可传入外层 tx 以并入更大事务）。
 */
export async function replaceActivePlanInTx(
  tx: Prisma.TransactionClient,
  userId: number,
  bookId: number,
  versesPerDay: number,
  reciteMode: "single" | "passage",
  passageSize: number
) {
  await tx.plan.updateMany({
    where: { userId, status: "active" },
    data: { status: "deleted" },
  });
  return tx.plan.create({
    data: { userId, bookId, versesPerDay, reciteMode, passageSize },
  });
}

export async function replaceActivePlan(
  userId: number,
  bookId: number,
  versesPerDay: number,
  reciteMode: "single" | "passage",
  passageSize: number
) {
  return prisma.$transaction((tx) =>
    replaceActivePlanInTx(tx, userId, bookId, versesPerDay, reciteMode, passageSize)
  );
}

export async function deletePlan(planId: number, userId: number, tx?: Prisma.TransactionClient) {
  const client = tx ?? prisma;
  return client.plan.updateMany({
    where: { id: planId, userId, status: "active" },
    data: { status: "deleted" },
  });
}

export async function updatePlan(
  planId: number,
  userId: number,
  data: {
    bookId?: number;
    versesPerDay?: number;
    reciteMode?: "single" | "passage";
    passageSize?: number;
  },
  tx?: Prisma.TransactionClient
) {
  const client = tx ?? prisma;
  return client.plan.update({
    where: { id: planId, userId, status: "active" },
    data,
  });
}

export async function deleteAllPlans(userId: number, tx?: Prisma.TransactionClient) {
  const client = tx ?? prisma;
  return client.plan.deleteMany({ where: { userId } });
}
