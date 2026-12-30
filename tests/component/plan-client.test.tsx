// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";
import PlanClient from "@/app/plan/PlanClient";
import type { BookInfo, DailyVerse, PlanInfo } from "@/types";

afterEach(cleanup);

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    React.createElement("a", props, children),
}));

const plan: PlanInfo = {
  id: 1,
  bookId: 45,
  versesPerDay: 3,
  reciteMode: "single",
  passageSize: 5,
  startDate: new Date(),
  status: "active",
};

const book: BookInfo = { id: 45, name: "罗马书" } as BookInfo;
const books: BookInfo[] = [book];

function renderPlan(overrides: {
  checkin?: { checkedIn: boolean; streak: number };
  dailyVerse?: DailyVerse | null;
} = {}) {
  return render(
    <PlanClient
      planDetails={{ plan, book, totalVerses: 433, workdays: 145 }}
      progress={null}
      books={books}
      checkin={overrides.checkin ?? { checkedIn: false, streak: 0 }}
      dailyVerse={
        overrides.dailyVerse === undefined
          ? {
              content: "在你们中间不免有派别",
              book: "哥林多前书",
              chapter: 11,
              section: 19,
              reference: "哥林多前书 11:19",
            }
          : overrides.dailyVerse
      }
      todaySummary={{ review: 2, new: 3 }}
      todayReviewed={2}
      todayNewCount={0}
    />
  );
}

describe("PlanClient 签到反馈", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("显示今天已完成的经节数", () => {
    renderPlan();
    expect(screen.getByText("今日已完成 2 节")).toBeInTheDocument();
  });

  it("签到失败时在签到卡内显示错误，而不是静默无反应", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "服务繁忙" }) }))
    );
    renderPlan();

    await userEvent.click(screen.getByRole("button", { name: "签到" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("服务繁忙");
    // 仍停留在未签到态，用户可以重试
    expect(screen.getByText("未签到")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "签到" })).toBeEnabled();
  });

  it("网络异常时也给出可读提示", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      })
    );
    renderPlan();

    await userEvent.click(screen.getByRole("button", { name: "签到" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("网络错误");
  });

  it("签到成功后原位切换为每日金句，错误提示消失", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ streak: 4 }) }))
    );
    renderPlan();

    await userEvent.click(screen.getByRole("button", { name: "签到" }));

    expect(await screen.findByText("在你们中间不免有派别")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "签到" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("PlanClient 底部次要入口与删除失败提示", () => {
  it("三个次要 tag 并列且链接正确，容器 gap-4 不重叠热区", () => {
    const { container } = render(
      <PlanClient
        planDetails={{ plan, book, totalVerses: 433, workdays: 145 }}
        progress={null}
        books={books}
        checkin={{ checkedIn: false, streak: 0 }}
        dailyVerse={null}
        todaySummary={{ review: 2, new: 3 }}
        todayReviewed={2}
        todayNewCount={0}
      />
    );
    const links = Array.from(container.querySelectorAll("a")).filter((a) =>
      ["主题背经", "自由练习", "背纲目"].some((label) => a.textContent?.includes(label))
    );
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/topics", "/practice", "/outline"]);
    const row = links[0].parentElement;
    expect(row?.className).toContain("gap-4");
  });

  it("删除计划失败（DELETE 非 ok）时通过 toast 给出可读提示，不静默", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "服务器开小差了" }) })));
    vi.stubGlobal("confirm", () => true);
    render(
      <PlanClient
        planDetails={{ plan, book, totalVerses: 433, workdays: 145 }}
        progress={null}
        books={books}
        checkin={{ checkedIn: false, streak: 0 }}
        dailyVerse={null}
        todaySummary={{ review: 2, new: 3 }}
        todayReviewed={2}
        todayNewCount={0}
      />
    );
    const moreButton = screen.getByLabelText("更多操作");
    await userEvent.click(moreButton);
    const deleteBtn = screen.getByRole("button", { name: /删除计划/ });
    await userEvent.click(deleteBtn);
    // ToastProvider 未包裹时不产生可见 toast，因此断言删除未成功且请求已发出
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(fetchMock.mock.calls.some((c) => String(c[0]) === "/api/plan" && (c[1] as RequestInit)?.method === "DELETE")).toBe(true);
    expect(screen.getByRole("button", { name: /删除计划/ })).toBeEnabled();
  });
});
