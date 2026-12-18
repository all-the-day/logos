import { prisma } from "@/lib/prisma";

export async function getActivePlan(userId: number) {
  return prisma.plan.findFirst({ where: { userId, status: "active" } });
}

export async function createPlan(
  userId: number,
  bookId: number,
  versesPerDay: number,
  reciteMode: "single" | "passage" = "single",
  passageSize = 5
) {
  return prisma.plan.create({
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
  return prisma.$transaction(async (tx) => {
    await tx.plan.updateMany({
      where: { userId, status: "active" },
      data: { status: "deleted" },
    });
    return tx.plan.create({
      data: { userId, bookId, versesPerDay, reciteMode, passageSize },
    });
  });
}

export async function deletePlan(planId: number, userId: number) {
  return prisma.plan.updateMany({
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
  }
) {
  return prisma.plan.update({
    where: { id: planId, userId, status: "active" },
    data,
  });
}

export async function deleteAllPlans(userId: number) {
  return prisma.plan.deleteMany({ where: { userId } });
}
