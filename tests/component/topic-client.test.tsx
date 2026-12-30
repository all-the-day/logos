// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import TopicsClient from "@/app/topics/TopicsClient";
import TopicDetailClient from "@/app/topics/TopicDetailClient";
import type { TopicDetail } from "@/services/topic";

const push = vi.fn();

afterEach(() => {
  cleanup();
  push.mockClear();
  vi.restoreAllMocks();
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

describe("TopicsClient 目录", () => {
  it("空态不向用户暴露运维命令", () => {
    render(<TopicsClient groups={[]} />);
    expect(screen.queryByText(/npm run/)).toBeNull();
    expect(screen.getByText(/主题内容正在准备中/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "主题背经" })).toBeInTheDocument();
    // 基础分区收纳自由练习与背纲目
    expect(screen.getByRole("link", { name: /自由练习/ })).toHaveAttribute("href", "/practice");
    expect(screen.getByRole("link", { name: /背纲目/ })).toHaveAttribute("href", "/outline");
  });

  it("按系列展示主题与已学进度", () => {
    render(
      <TopicsClient
        groups={[
          {
            series: "信仰基要",
            topics: [
              { slug: "gospel", name: "福音", summary: "认识福音", series: "信仰基要", verseCount: 4, learnedCount: 2, verseRange: "罗马书 1:16-17" },
            ],
          },
        ]}
      />
    );
    expect(screen.getByText("信仰基要")).toBeInTheDocument();
    expect(screen.getByText("已学 2/4")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /福音/ })).toHaveAttribute("href", "/topics?topic=gospel");
  });
});

describe("TopicDetailClient 详情", () => {
  const detail: TopicDetail = {
    slug: "gospel",
    name: "福音",
    summary: "认识福音",
    series: "信仰基要",
    verseCount: 2,
    learnedCount: 1,
    verses: [
      { position: 1, reference: "罗马书 1:16", state: "mastered" },
      { position: 2, reference: "罗马书 1:17", state: "new" },
    ],
  };

  it("点击开始先 POST 补卡，成功后才跳转 start=1 会话", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ slug: "gospel", count: 2, created: 1 }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<TopicDetailClient detail={detail} />);
    fireEvent.click(screen.getByRole("button", { name: /开始背诵/ }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/topics?topic=gospel&start=1");
    });
    expect(fetchMock).toHaveBeenCalledWith("/api/topics", expect.objectContaining({ method: "POST" }));
    vi.unstubAllGlobals();
  });

  it("补卡接口报错时展示错误且不跳转", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: "没有找到该主题" }),
    }));

    render(<TopicDetailClient detail={detail} />);
    fireEvent.click(screen.getByRole("button", { name: /开始背诵/ }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("没有找到该主题");
    });
    expect(push).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
