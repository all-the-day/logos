// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import OutlineSetupClient from "@/app/outline/OutlineSetupClient";
import type { OutlineBookSummary } from "@/services/outline";

const push = vi.fn();

afterEach(() => {
  cleanup();
  push.mockClear();
});

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    React.createElement("a", props, children),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

const books: OutlineBookSummary[] = [
  { bookId: 45, bookName: "罗马书", tiers: [
    { tier: 1, level: 1, count: 8 },
    { tier: 2, level: 2, count: 39 },
  ] },
  { bookId: 50, bookName: "腓立比书", tiers: [
    { tier: 1, level: 1, count: 6 },
    { tier: 2, level: 2, count: 21 },
  ] },
];

describe("OutlineSetupClient 书卷范围", () => {
  it("有进行中的计划：书卷锁死为计划书卷，不出现书卷选择器", () => {
    render(
      <OutlineSetupClient
        books={books}
        planBook={{ bookId: 45, bookName: "罗马书" }}
      />
    );

    expect(screen.getAllByText("罗马书").length).toBeGreaterThan(0);
    expect(screen.getByText("当前计划")).toBeInTheDocument();
    // 没有两个书卷选择下拉（旧约/新约）
    expect(screen.queryByLabelText(/选择新约书卷/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/选择旧约书卷/)).not.toBeInTheDocument();
    // 档位仍是计划书卷的
    expect(screen.getByText(/第 1 档 · 主干/)).toBeInTheDocument();
    expect(screen.getByText("8 条")).toBeInTheDocument();
  });

  it("有计划时开始链接不带 book，只带 tier", () => {
    render(
      <OutlineSetupClient
        books={books}
        planBook={{ bookId: 45, bookName: "罗马书" }}
      />
    );

    fireEvent.click(screen.getByText(/第 2 档/));
    fireEvent.click(screen.getByRole("button", { name: "开始背纲目" }));

    expect(push).toHaveBeenCalledWith("/outline?tier=2");
  });

  it("没有计划：出现书卷选择器，可自由选卷，链接带 book", () => {
    render(<OutlineSetupClient books={books} planBook={null} />);

    expect(screen.queryByText("当前计划")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "开始背纲目" }));
    // 未选书卷时不能开始
    expect(push).not.toHaveBeenCalled();
  });

  it("没有计划但已回填书卷：档位按该书卷显示", () => {
    render(<OutlineSetupClient books={books} planBook={null} initial={{ bookId: 50 }} />);

    expect(screen.getByText("6 条")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "开始背纲目" }));
    expect(push).toHaveBeenCalledWith("/outline?tier=1&book=50");
  });

  it("错误信息照常展示（例如带着与计划不符的书卷参数）", () => {
    render(
      <OutlineSetupClient
        books={books}
        planBook={{ bookId: 45, bookName: "罗马书" }}
        error="当前计划是《罗马书》，只能背该卷纲目"
      />
    );

    expect(screen.getByText("当前计划是《罗马书》，只能背该卷纲目")).toBeInTheDocument();
  });
});
