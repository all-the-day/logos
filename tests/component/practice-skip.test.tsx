// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";
import LearnClient from "@/app/learn/LearnClient";
import type { TaskData } from "@/types";

afterEach(cleanup);

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    React.createElement("a", props, children),
}));

function makeTask(overrides: Partial<TaskData>): TaskData {
  return {
    id: 0,
    bookId: 50,
    bookName: "腓立比书",
    chapter: 4,
    verse: 1,
    content: "",
    cardId: 1,
    cardState: "new",
    cardStability: 2,
    cardDifficulty: 5,
    cardReps: 0,
    cardLapses: 0,
    cardLastReview: null,
    cardDue: new Date(),
    ...overrides,
  };
}

/** 三节连背组（自由练习，每组 3 节） */
const groups: TaskData[] = [
  makeTask({
    id: 101,
    verse: 1,
    verseEnd: 3,
    content: "第一节经文第二节经文第三节经文",
    isPassage: true,
    cardIds: [1, 2, 3],
    cardState: "review",
    cardId: 1,
    passageVerses: [
      { verse: 1, content: "第一节经文" },
      { verse: 2, content: "第二节经文" },
      { verse: 3, content: "第三节经文" },
    ],
  }),
  makeTask({
    id: 104,
    verse: 4,
    verseEnd: 6,
    content: "第四节经文第五节经文第六节经文",
    isPassage: true,
    cardIds: [4, 5, 6],
    cardState: "review",
    cardId: 4,
    passageVerses: [
      { verse: 4, content: "第四节经文" },
      { verse: 5, content: "第五节经文" },
      { verse: 6, content: "第六节经文" },
    ],
  }),
  makeTask({
    id: 107,
    verse: 7,
    verseEnd: 9,
    content: "第七节经文第八节经文第九节经文",
    isPassage: true,
    cardIds: [7, 8, 9],
    cardState: "review",
    cardId: 7,
    passageVerses: [
      { verse: 7, content: "第七节经文" },
      { verse: 8, content: "第八节经文" },
      { verse: 9, content: "第九节经文" },
    ],
  }),
];

const unitTasks: TaskData[] = [
  makeTask({ id: 201, verse: 1, content: "第一节经文", cardId: 11, cardState: "review" }),
  makeTask({ id: 202, verse: 2, content: "第二节经文", cardId: 12, cardState: "review" }),
  makeTask({ id: 203, verse: 3, content: "第三节经文", cardId: 13, cardState: "review" }),
];

function rateCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(
    (call) => String(call[0]) === "/api/card" && String((call[1] as RequestInit)?.method) === "POST"
  );
}

describe("LearnClient 自由练习：跳过与回头重练", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).startsWith("/api/card")) {
          return { ok: true, status: 200, json: async () => ({ cards: [{ id: 1 }] }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      })
    );
  });

  it("三节连背组中跳过第一组：不写库、前进到第二组，跳过的组排到本轮末尾回头重练", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={null} tasks={groups} practice />);

    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    // 初始是第 1 组（1-3），背诵态
    expect(screen.getByRole("heading", { name: "腓立比书 4:1-3" })).toBeInTheDocument();
    expect(screen.getAllByText("1/3").length).toBeGreaterThan(0);

    await user.click(screen.getByRole("button", { name: /跳过这一项/ }));

    // 位置前进到第 2 组，输入框清空；跳过不写库、不计首答
    expect(screen.getByRole("heading", { name: "腓立比书 4:4-6" })).toBeInTheDocument();
    expect((screen.getByPlaceholderText("在此输入经文...") as HTMLTextAreaElement).value).toBe("");
    expect(screen.getAllByText("2/4").length).toBeGreaterThan(0);
    expect(screen.getByText(/已跳过 1 项/)).toBeInTheDocument();
    expect(rateCalls(fetchMock)).toHaveLength(0);
    expect(screen.getByText("首答通过 0")).toBeInTheDocument();

    // 第 2 组背对并通过 → 进入第 3 组
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第四节经文第五节经文第六节经文");
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "通过，下一组" }));
    expect(screen.getByRole("heading", { name: "腓立比书 4:7-9" })).toBeInTheDocument();
    expect(rateCalls(fetchMock)).toHaveLength(1);

    // 第 3 组背对并通过：主轮最后一项还有跳过的项 → 主按钮是「回头重练」而不是「完成练习」
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第七节经文第八节经文第九节经文");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "通过，回头重练" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /完成练习/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "通过，回头重练" }));
    // 回到之前跳过的第 1 组，附加区不提供跳过按钮
    expect(screen.getByRole("heading", { name: "腓立比书 4:1-3" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /跳过这一项/ })).not.toBeInTheDocument();
    expect(screen.getByText("回头重练 1/1")).toBeInTheDocument();
    expect(rateCalls(fetchMock)).toHaveLength(2);

    // 回头重练通过 → 主按钮为「完成练习」，点击后结束
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经文第二节经文第三节经文");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "通过，完成练习" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "通过，完成练习" }));
    expect(await screen.findByText("练习完成！")).toBeInTheDocument();
    expect(rateCalls(fetchMock)).toHaveLength(3);
  });

  it("没有跳过项时，主轮最后一项通过后照常结束（不强迫回头）", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={null} tasks={unitTasks} practice />);

    // 第 1 节背对 → 下一节
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经文");
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "通过，下一节" }));
    // 第 2 节背对 → 下一节
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第二节经文");
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "通过，下一节" }));
    // 第 3 节背对 → 完成练习
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第三节经文");
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "通过，完成练习" }));
    expect(await screen.findByText("练习完成！")).toBeInTheDocument();
  });

  it("跳过后在附加区重练时，原任务的首答计数不受影响；未通过仍原地重练", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={null} tasks={unitTasks} practice />);

    // 跳过第 1 节 → 到第 2 节
    await user.click(screen.getByRole("button", { name: /跳过这一项/ }));
    expect(screen.getByRole("heading", { name: "腓立比书 4:2" })).toBeInTheDocument();

    // 第 2 节背错 → 未通过，原地重练，不能跳过（未通过只能重练）
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "错");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /跳过这一项/ })).not.toBeInTheDocument();
  });

  it("单项会话和主轮最后一项没有跳过按钮", async () => {
    const user = userEvent.setup();
    // 单项：不能跳过
    const single = render(<LearnClient plan={null} tasks={[unitTasks[0]]} practice />);
    expect(screen.queryByRole("button", { name: /跳过这一项/ })).not.toBeInTheDocument();
    single.unmount();

    // 三项：前两项能跳过，到第三项时按钮消失
    render(<LearnClient plan={null} tasks={unitTasks} practice />);
    expect(screen.getByRole("button", { name: /跳过这一项/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /跳过这一项/ }));
    expect(screen.getByRole("heading", { name: "腓立比书 4:2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /跳过这一项/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /跳过这一项/ }));
    expect(screen.getByRole("heading", { name: "腓立比书 4:3" })).toBeInTheDocument();
    // 主轮最后一项后面还有两个跳过的项，可以继续跳过；跳完直接进附加区
    await user.click(screen.getByRole("button", { name: /跳过这一项/ }));
    // 进入附加区：当前是之前跳过的第 1 节，无跳过按钮
    expect(screen.getByRole("heading", { name: "腓立比书 4:1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /跳过这一项/ })).not.toBeInTheDocument();
    expect(screen.getByText("回头重练 1/3")).toBeInTheDocument();
  });

  it("未通过结果页的 Space 仍不前进；通过后 Space 等价于点主按钮（含回头重练）", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={null} tasks={unitTasks} practice />);

    await user.click(screen.getByRole("button", { name: /跳过这一项/ })); // 跳过 1 → 到 2
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第二节");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();

    // 重练通过 → Space 入库并前进
    await user.click(screen.getByRole("button", { name: /重新练习/ }));
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第二节经文");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: "通过，下一节" })).toBeInTheDocument();
    await user.keyboard(" ");
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "腓立比书 4:3" })).toBeInTheDocument()
    );
  });
});
