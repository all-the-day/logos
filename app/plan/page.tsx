import type { Metadata } from "next";
export const dynamic = "force-dynamic";
import { redirect } from "next/navigation";
import * as planService from "@/services/plan";
import * as learnService from "@/services/learn";
import * as checkinService from "@/services/checkin";
import * as cardDb from "@/db/card";
import * as verseDb from "@/db/verse";
import { getDailyVerse } from "@/lib/dailyverse";
import { requireUser } from "@/lib/auth";
import PlanClient from "./PlanClient";

export const metadata: Metadata = {
  title: "Logos - 背经",
};

export default async function PlanPage() {
  const user = await requireUser();
  if (!user) redirect("/login");

  const planDetails = await planService.getActivePlanDetails(user.id);

  // 单次渲染取同一个 now，摘要与 /learn 队列（以及今日复习/新卡计数）使用同一时间基准
  const now = new Date();

  let progress = null;
  let todaySummary = null;
  let todayReviewed = 0;
  let todayNewCount = 0;
  if (planDetails) {
    progress = await cardDb.getCardProgress(planDetails.plan.bookId, user.id);
    todaySummary = await learnService.getTodaySummary(user.id, now);
    todayReviewed = await cardDb.getTodayReviewedCount(user.id);
    todayNewCount = await cardDb.getTodayNewCount(user.id, planDetails.plan.bookId);
  }

  const books = await verseDb.getAllBooks();
  const checkin = await checkinService.getCheckinStatus(user.id);
  const dailyVerse = await getDailyVerse();

  return (
    <PlanClient
      planDetails={JSON.parse(JSON.stringify(planDetails))}
      progress={JSON.parse(JSON.stringify(progress))}
      books={JSON.parse(JSON.stringify(books))}
      checkin={JSON.parse(JSON.stringify(checkin))}
      dailyVerse={JSON.parse(JSON.stringify(dailyVerse))}
      todaySummary={todaySummary}
      todayReviewed={todayReviewed}
      todayNewCount={todayNewCount}
    />
  );
}
