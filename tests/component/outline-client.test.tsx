// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import OutlineSessionClient from "@/app/outline/OutlineSessionClient";
import type { OutlineSession, OutlineTask } from "@/services/outline";

afterEach(cleanup);

// next/link 在 jsdom 下需要 router 上下文，mock 成普通 <a>
vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    React.createElement("a", props, children),
}));

function task(
  seq: number,
  numberLabel: string,
  title: string,
  rangeLabel: string | null = null
): OutlineTask {
  return {
    seq,
    level: 1,
    content: `${numberLabel}\u3000${title}\u3000${rangeLabel ?? ""}`.trim(),
    numberLabel,
    title,
    rangeLabel,
  };
}

function session(groups: OutlineTask[][]): OutlineSession {
  return {
    bookId: 45,
    bookName: "罗马书",
    tiers: [
      { tier: 1, level: 1, count: 8 },
      { tier: 2, level: 2, count: 39 },
    ],
    tier: 1,
    level: 1,
    total: groups.reduce((n, g) => n + g.length, 0),
    groups: groups.map((rows) => ({ path: [rows[0].title], rows })),
  };
}

const twoGroups = session([
  [task(1, "壹", "引言"), task(2, "贰", "定罪")],
  [task(3, "叁", "称义")],
]);

function typeAnswer(text: string) {
  fireEvent.change(screen.getByLabelText(/默写第 .* 条纲目/), {
    target: { value: text },
  });
}

describe("OutlineSessionClient 背纲目动线", () => {
  it("先进入查看态：只显示组号与条数，不泄露标题", () => {
    render(<OutlineSessionClient session={twoGroups} />);

    expect(screen.getByText("第 1 组 · 共 2 条")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始默写" })).toBeInTheDocument();
    // 主动回忆：查看态不出现任何标题
    expect(screen.queryByText("引言")).not.toBeInTheDocument();
    expect(screen.queryByText("定罪")).not.toBeInTheDocument();
  });

  it("未通过时只有「重新练习」，没有前进按钮", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("引言\n错得离谱");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(
      screen.getByRole("button", { name: "未通过，重新练习" })
    ).toBeInTheDocument();
    // 前进按钮只以「通过，…」开头，未通过时不得出现
    expect(screen.queryByRole("button", { name: /^通过/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "下一组" })).not.toBeInTheDocument();
  });

  it("通过后「重新练习」与「下一组」并列，按钮可访问名带状态", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("引言\n定罪");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(screen.getByRole("button", { name: /通过，再背一遍/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "通过，下一组" })).toBeInTheDocument();
    // 不单独出现「通过」文字，状态只由按钮语义色表达
    expect(screen.queryByText("通过")).not.toBeInTheDocument();
  });

  it("点「下一组」进入下一组，最后一组仍叫「下一组」并结束会话（无「完成」按钮）", () => {
    render(<OutlineSessionClient session={twoGroups} />);

    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("引言\n定罪");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    fireEvent.click(screen.getByRole("button", { name: "通过，下一组" }));

    expect(screen.getByText("第 2 组 · 共 1 条")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("称义");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    // 与 /learn 一致：最后一项不出现「完成」按钮，仍是「下一组」
    expect(screen.queryByRole("button", { name: /完成/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "通过，下一组" }));
    expect(screen.getByText("纲目背完了！")).toBeInTheDocument();
    expect(screen.getByText("罗马书 · 第 1 档 · 共 3 条")).toBeInTheDocument();
  });

  it("「重新练习」清空输入并回到默写态，组号不变", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("引言\n错的");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    fireEvent.click(screen.getByRole("button", { name: "未通过，重新练习" }));

    const textarea = screen.getByLabelText(/默写第 1 组的 2 条纲目/) as HTMLTextAreaElement;
    expect(textarea.value).toBe("");
    expect(screen.getByText("第 1 组 · 2 条")).toBeInTheDocument();
  });

  it("结果页按条展示编号与经节范围供核对", () => {
    const withRange = session([
      [task(1, "叁", "称义", "三21～五11")],
    ]);
    render(<OutlineSessionClient session={withRange} />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("称义");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    expect(screen.getByText(/叁/)).toBeInTheDocument();
    expect(screen.getByText(/三21～五11/)).toBeInTheDocument();
  });

  it("空输入时提交按钮禁用，避免空提交拿到 0 分", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));

    expect(screen.getByRole("button", { name: "提交" })).toBeDisabled();
  });
});

describe("OutlineSessionClient 快捷键守卫与完成页链接", () => {
  it("通过后焦点在「重新练习」按钮上按 Space：不前进、不跳到下一组", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("引言\n定罪");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    const retry = screen.getByRole("button", { name: /通过，再背一遍/ });
    retry.focus();
    fireEvent.keyDown(retry, { key: " ", code: "Space" });

    // 仍停留在第 1 组结果页，没有进入第 2 组
    expect(screen.getByRole("button", { name: "通过，下一组" })).toBeInTheDocument();
    expect(screen.queryByText("第 2 组 · 共 1 条")).not.toBeInTheDocument();
  });

  it("通过后焦点不在按钮/链接/输入框，按 Space 才前进", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("引言\n定罪");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    // document.body 不是按钮/链接/输入框 → Space 应生效并前进到第 2 组
    fireEvent.keyDown(document.body, { key: " ", code: "Space" });
    expect(screen.getByText("第 2 组 · 共 1 条")).toBeInTheDocument();
  });

  it("未通过时按 Space 不前进、不结束", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("引言\n错得离谱");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));

    fireEvent.keyDown(document.body, { key: " ", code: "Space" });
    expect(screen.getByRole("button", { name: "未通过，重新练习" })).toBeInTheDocument();
    // 未通过没有「下一组」，没有进入第 2 组
    expect(screen.queryByRole("button", { name: /^通过/ })).not.toBeInTheDocument();
    expect(screen.queryByText("第 2 组 · 共 1 条")).not.toBeInTheDocument();
  });

  it("进度条容器带 role=group，aria-label 对屏幕阅读器生效", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    expect(
      screen.getByRole("group", { name: /本轮共 2 组/ })
    ).toBeInTheDocument();
  });

  it("完成页「再背一遍」：未锁定书卷时链接带 book 与 tier", () => {
    render(<OutlineSessionClient session={twoGroups} />);
    const finish = () => {
      fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
      typeAnswer("引言\n定罪");
      fireEvent.click(screen.getByRole("button", { name: "提交" }));
      fireEvent.click(screen.getByRole("button", { name: "通过，下一组" }));
      fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
      typeAnswer("称义");
      fireEvent.click(screen.getByRole("button", { name: "提交" }));
      fireEvent.click(screen.getByRole("button", { name: "通过，下一组" }));
    };
    finish();
    const retryLink = screen.getByRole("link", { name: "再背一遍" });
    expect(retryLink).toHaveAttribute("href", `/outline?book=${twoGroups.bookId}&tier=${twoGroups.tier}`);
  });

  it("完成页「再背一遍」：lockedBook 时链接只带 tier，不带 book", () => {
    render(<OutlineSessionClient session={twoGroups} lockedBook />);
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("引言\n定罪");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    fireEvent.click(screen.getByRole("button", { name: "通过，下一组" }));
    fireEvent.click(screen.getByRole("button", { name: "开始默写" }));
    typeAnswer("称义");
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    fireEvent.click(screen.getByRole("button", { name: "通过，下一组" }));

    const retryLink = screen.getByRole("link", { name: "再背一遍" });
    expect(retryLink).toHaveAttribute("href", `/outline?tier=${twoGroups.tier}`);
  });
});
