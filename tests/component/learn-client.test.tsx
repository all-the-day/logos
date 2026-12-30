// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";
import LearnClient from "@/app/learn/LearnClient";
import type { PlanInfo, TaskData } from "@/types";

// vitest 未开 globals，testing-library 不会自动清理 DOM，需手动 cleanup 防跨用例污染
afterEach(cleanup);

// next/link 在 jsdom 下需要 router 上下文，mock 成普通 <a>
vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    React.createElement("a", props, children),
}));

const plan: PlanInfo = {
  id: 1,
  bookId: 1,
  versesPerDay: 2,
  reciteMode: "single",
  passageSize: 5,
  startDate: new Date(),
  status: "active",
};

function makeTask(overrides: Partial<TaskData>): TaskData {
  return {
    id: 0, bookId: 1, bookName: "罗马书", chapter: 1, verse: 0, content: "",
    cardId: 0, cardState: "new", cardStability: 2, cardDifficulty: 5,
    cardReps: 0, cardLapses: 0, cardLastReview: null, cardDue: new Date(),
    ...overrides,
  };
}

const tasks: TaskData[] = [
  makeTask({ id: 101, chapter: 1, verse: 1, content: "第一节经文", cardId: 1, cardState: "review", cardStability: 5, cardReps: 3 }),
  makeTask({ id: 102, chapter: 1, verse: 2, content: "第二节经文", cardId: 2, cardState: "new" }),
];

describe("LearnClient 跨节状态隔离（复现：上一节的输入/比对残留到下一节）", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).startsWith("/api/card")) {
        return { ok: true, status: 200, json: async () => ({ card: { id: 1 }, nextInterval: 1 }) };
      }
      if (String(url).startsWith("/api/annotation")) {
        return { ok: true, status: 200, json: async () => ({ annotation: null }) };
      }
      if (String(url).startsWith("/api/note")) {
        return { ok: true, status: 200, json: async () => ({ notes: [] }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }));
  });

  it("上一节通过并点「下一节」后切到下一节：输入框清空，误用旧文提交不会按旧节判 100%", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={tasks} />);

    // 第一个任务是复习卡 → 直接进入背诵态，输入框为空
    const textarea = screen.getByPlaceholderText("在此输入经文...") as HTMLTextAreaElement;
    expect(textarea.value).toBe("");

    // 输入第一节并提交 → 与本节一致，判 100%
    await user.type(textarea, "第一节经文");
    await user.keyboard("{Enter}");
    expect(screen.getByText("准确率 100%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "通过，下一节" })).toBeInTheDocument();

    // 通过后点「下一节」→ 入库并进入下一项
    await user.click(screen.getByRole("button", { name: /下一节/ }));
    await screen.findByRole("heading", { name: "罗马书 1:2" });

    // 第二个任务是新卡 → 查看态 → 开始背诵
    await user.click(screen.getByRole("button", { name: /开始背诵/ }));

    // 关键断言（修复点）：进入下一节背诵态时输入框为空，不残留第一节内容
    const textarea2 = screen.getByPlaceholderText("在此输入经文...") as HTMLTextAreaElement;
    expect(textarea2.value).toBe("");

    // 用户仍按上一节的记忆输入并提交 → 不应判 100%，比对目标应为第二节
    await user.type(textarea2, "第一节经文");
    await user.keyboard("{Enter}");

    // 结果页"原文"是第二节，且准确率不是 100%
    expect(screen.getByText("第二节经文")).toBeInTheDocument();
    expect(screen.getByText(/准确率 (?!100%)/)).toBeInTheDocument();
  });

  it("最后一节通过后点「下一节」即结束（没有单独的「完成」按钮）", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={tasks} />);

    // 任务 1（复习卡）：通过 → 下一节
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经文");
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: /下一节/ }));
    await screen.findByRole("heading", { name: "罗马书 1:2" });

    // 任务 2（新卡）：查看 → 背诵 → 通过
    await user.click(screen.getByRole("button", { name: /开始背诵/ }));
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第二节经文");
    await user.keyboard("{Enter}");

    // 最后一项显示「完成学习」
    expect(screen.getByRole("button", { name: /完成学习/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /完成学习/ }));

    expect(await screen.findByText("今日任务已完成！")).toBeInTheDocument();
  });

  it("多章任务不显示章节快速跳转，学习只能顺序推进", () => {
    const multiChapterTasks = [
      makeTask({ id: 111, chapter: 1, verse: 1, content: "第一章经文", cardId: 11 }),
      makeTask({ id: 112, chapter: 2, verse: 1, content: "第二章经文", cardId: 12 }),
    ];
    render(<LearnClient plan={plan} tasks={multiChapterTasks} />);

    // 新卡查看态只保留当前任务的开始入口，不提供能跳过任务的章节按钮。
    expect(screen.queryByText("快速跳转")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "1 (1)" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "2 (1)" })).not.toBeInTheDocument();
  });

  it("未通过：顶部只显示「重新练习」，点击后原地重背同一节", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={tasks} />);

    // 任务 1：只背出 4/5 字（漏了"文"），80% < 90%
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经");
    await user.keyboard("{Enter}");
    expect(screen.getByText("准确率 80%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    // 未通过没有「下一节」
    expect(screen.queryByRole("button", { name: /下一节/ })).not.toBeInTheDocument();

    // 重新练习 → 还是同一节，输入框清空
    await user.click(screen.getByRole("button", { name: /重新练习/ }));
    expect(screen.getByRole("heading", { name: "罗马书 1:1" })).toBeInTheDocument();
    const retryInput = screen.getByPlaceholderText("在此输入经文...") as HTMLTextAreaElement;
    expect(retryInput.value).toBe("");

    // 这次背对 → 通过，首答仍算未通过
    await user.type(retryInput, "第一节经文");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: "通过，下一节" })).toBeInTheDocument();
    expect(screen.getByText("首答通过 0")).toBeInTheDocument();
  });

  it("未通过结果页按 Space 不前进、不结束、不写库", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={tasks} />);

    // 任务 1：只背出 4/5 字（80%），未通过
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经");
    await user.keyboard("{Enter}");
    expect(screen.getByText("准确率 80%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();

    // Space：仍是同一节结果页，没有入库
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "罗马书 1:1" })).toBeInTheDocument();
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(
      fetchMock.mock.calls.filter(
        (call) => String(call[0]) === "/api/card" && String((call[1] as RequestInit)?.method) === "POST"
      )
    ).toHaveLength(0);

    // 输入框获得焦点时按 Space（普通按键被拦截，不会变成前进）
    const textarea = screen.queryByPlaceholderText("在此输入经文...");
    if (textarea) {
      await user.click(textarea);
      await user.keyboard(" ");
      expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    }
  });

  it("结果页 Space 不覆盖聚焦按钮的原生动作", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={tasks} />);

    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经");
    await user.keyboard("{Enter}");
    const failedRetry = screen.getByRole("button", { name: "未通过，重新练习" });
    failedRetry.focus();
    await user.keyboard(" ");
    expect(screen.getByPlaceholderText("在此输入经文...")).toHaveValue("");

    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经文");
    await user.keyboard("{Enter}");
    const passedRetry = screen.getByRole("button", { name: "通过，再练一遍" });
    passedRetry.focus();
    await user.keyboard(" ");
    expect(screen.getByPlaceholderText("在此输入经文...")).toHaveValue("");

    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(
      fetchMock.mock.calls.some(
        (call) => String(call[0]) === "/api/card" && String((call[1] as RequestInit)?.method) === "POST"
      )
    ).toBe(false);
  });

  it("最后一项未通过时按 Space 不结束会话；通过后 Space 才前进并入库", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={tasks} />);

    // 任务 1（80% 未通过）→ Space 不前进
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经");
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(screen.getByRole("heading", { name: "罗马书 1:1" })).toBeInTheDocument();

    // 重练并通过 → 点「下一节」到任务 2
    await user.click(screen.getByRole("button", { name: /重新练习/ }));
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经文");
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "通过，下一节" }));
    await screen.findByRole("heading", { name: "罗马书 1:2" });

    // 任务 2（最后一项）：先查看到背诵
    await user.click(screen.getByRole("button", { name: /开始背诵/ }));
    // 未通过（只写 3/5 字 = 60%）→ Space 不得结束会话
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第二节");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    expect(screen.queryByText("今日任务已完成！")).not.toBeInTheDocument();

    // 重新练习并通过 → 结果页按 Space 等于点「完成学习」
    await user.click(screen.getByRole("button", { name: /重新练习/ }));
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第二节经文");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: "通过，完成学习" })).toBeInTheDocument();
    await user.keyboard(" ");
    expect(await screen.findByText("今日任务已完成！")).toBeInTheDocument();
  });

  it("新卡短经节的填空显示与提交使用同一密度，错填不会通过", async () => {
    const user = userEvent.setup();
    const shortNewTask = makeTask({
      id: 103,
      chapter: 2,
      verse: 1,
      content: "耶稣哭了",
      cardId: 3,
      cardState: "new",
    });
    render(<LearnClient plan={plan} tasks={[shortNewTask]} />);

    await user.click(screen.getByRole("button", { name: "填空" }));
    await user.click(screen.getByRole("button", { name: "开始背诵" }));
    await user.type(screen.getByPlaceholderText("填空 1"), "错");
    await user.click(screen.getByRole("button", { name: "提交" }));

    expect(screen.getByText("准确率 75%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(
      fetchMock.mock.calls.some(
        (call) => String(call[0]) === "/api/card" && String((call[1] as RequestInit)?.method) === "POST"
      )
    ).toBe(false);
  });

  it("未通过可以一直原地重练，不限次数", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={tasks} />);

    for (let i = 0; i < 4; i++) {
      await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经");
      await user.keyboard("{Enter}");
      await user.click(await screen.findByRole("button", { name: /重新练习/ }));
      expect(screen.getByRole("heading", { name: "罗马书 1:1" })).toBeInTheDocument();
    }
    expect(screen.getByPlaceholderText("在此输入经文...")).toBeInTheDocument();
  });

  it("通过后点「下一组」才入库：未通过不写分，补考通过封顶「正确」", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={tasks} />);

    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const rateCalls = () =>
      fetchMock.mock.calls.filter(
        (call) => String(call[0]) === "/api/card" && String((call[1] as RequestInit)?.method) === "POST"
      );

    // 先失败一次 → 提交时不写库
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    expect(rateCalls()).toHaveLength(0);

    // 重新练习并背对 → 仍不写库，要点「下一节」才入库
    await user.click(screen.getByRole("button", { name: /重新练习/ }));
    await user.type(screen.getByPlaceholderText("在此输入经文..."), "第一节经文");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: "通过，下一节" })).toBeInTheDocument();
    expect(rateCalls()).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: /下一节/ }));
    await screen.findByRole("heading", { name: "罗马书 1:2" });

    expect(rateCalls()).toHaveLength(1);
    const body = JSON.parse(String((rateCalls()[0][1] as RequestInit).body));
    // 补考通过：accuracy 100% 本应 EASY(4)，封顶为 GOOD(3)
    expect(body).toEqual({ cardId: 1, rating: 3 });
    // 首答未通过：计数不涨
    expect(screen.getByText("首答通过 0")).toBeInTheDocument();
  });
});

describe("LearnClient 填空模式与连背组 / Enter 焦点守卫", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).startsWith("/api/card")) {
        return { ok: true, status: 200, json: async () => ({ cards: [{ id: 1, state: "learning" }] }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }));
  });

  function passageTask(overrides: Partial<TaskData> = {}): TaskData {
    return makeTask({
      id: 201,
      chapter: 2,
      verse: 1,
      verseEnd: 2,
      content: "第一节经文第二节经文",
      cardId: 21,
      cardIds: [21, 22],
      isPassage: true,
      cardState: "review",
      passageVerses: [
        { verse: 1, content: "第一节经文" },
        { verse: 2, content: "第二节经文" },
      ],
      ...overrides,
    });
  }

  it("在单节勾选填空后切到连背组（fillMode 残留）：连背组不挖空、不出填空框，正常全文提交判 100%", async () => {
    const user = userEvent.setup();
    // 任务 1（单节，勾选填空后通过）→ 任务 2（连背组），fillMode 残留为 true
    const twoTasks: TaskData[] = [
      makeTask({ id: 101, chapter: 1, verse: 1, content: "第一节经文", cardId: 1, cardState: "review" }),
      passageTask(),
    ];
    render(<LearnClient plan={plan} tasks={twoTasks} />);

    // 单节：勾选填空偏好 → 出现填空输入框；填对并提交通过
    await user.click(screen.getByRole("button", { name: "填空" }));
    await user.type(screen.getByPlaceholderText("填空 1"), "第一节经文");
    // 文段挖空可能不止一个空，逐一补齐剩余空
    const blanks = screen.getAllByPlaceholderText(/^填空 \d+$/) as HTMLInputElement[];
    const rawAnswer = "第一节经文";
    for (let i = 1; i < blanks.length; i++) {
      // 用原文中对应的字填充（保证整节还原）
      await user.type(blanks[i], rawAnswer[i] ?? "");
    }
    await user.click(screen.getByRole("button", { name: "提交" }));
    await user.click(await screen.findByRole("button", { name: /下一节/ }));
    await screen.findByRole("heading", { name: "罗马书 2:1-2" });

    // 连背组：绝不进入填空——不出现填空 input，也没有填空/全文切换按钮
    expect(screen.queryByPlaceholderText("填空 1")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "全文" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "填空" })).not.toBeInTheDocument();
    const textarea = screen.getByPlaceholderText("在此输入经文...") as HTMLTextAreaElement;
    expect(textarea).toBeInTheDocument();

    // 正常输入整组原文提交 → 100%，不因残留 fillMode 用空串比对成 0%
    await user.type(textarea, "第一节经文第二节经文");
    await user.keyboard("{Enter}");
    expect(screen.getByText("准确率 100%")).toBeInTheDocument();
    // 连背组是本次 2 项任务的最后一项 → 主按钮文案为「完成学习」
    expect(screen.getByRole("button", { name: "通过，完成学习" })).toBeInTheDocument();
  });

  it("单节勾选填空后直接切任务到连背组（fillMode 残留）：仍按连背组全文默写判定", async () => {
    render(<LearnClient plan={plan} tasks={[passageTask()]} />);

    // 连背组不显示填空题切换按钮，且默认就是文本默写框
    expect(screen.queryByRole("button", { name: "填空" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "全文" })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("填空 1")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("在此输入经文...")).toBeInTheDocument();
  });

  it("背诵态焦点在返回链接上按 Enter：不触发提交（保留原生导航）", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={[tasks[0]]} />);

    const textarea = screen.getByPlaceholderText("在此输入经文...");
    // 等组件进入背诵态的自动聚焦（100ms 定时器）落定，避免它在按键前把焦点抢回 textarea
    await waitFor(() => expect(textarea).toHaveFocus(), { timeout: 500 });
    await user.type(textarea, "第一节经文");

    const backLink = screen.getByRole("link", { name: /返回计划/ });
    backLink.focus();
    expect(backLink).toHaveFocus();
    await user.keyboard("{Enter}");

    // 未提交：仍在默写态，没有结果页
    expect(screen.queryByText(/准确率/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("在此输入经文...")).toBeInTheDocument();
  });

  it("单节勾选填空后焦点在「全文/填空」切换按钮上按 Enter：不触发提交", async () => {
    const user = userEvent.setup();
    render(<LearnClient plan={plan} tasks={[tasks[0]]} />);

    const toggle = screen.getByRole("button", { name: "填空" });
    const textarea = screen.getByPlaceholderText("在此输入经文...");
    // 等自动聚焦（100ms 定时器）完成后再输入，避免定时器把焦点抢回 textarea
    await waitFor(() => expect(textarea).toHaveFocus(), { timeout: 500 });
    await user.type(textarea, "第一节经文");

    toggle.focus();
    expect(toggle).toHaveFocus();
    await user.keyboard("{Enter}");

    // 未提交：没有结果页；切换按钮的原生点击生效（变为「全文」）
    expect(screen.queryByText(/准确率/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "全文" })).toBeInTheDocument();
  });
});
