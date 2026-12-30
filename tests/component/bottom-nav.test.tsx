// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import { BottomNavWrapper } from "@/components/BottomNavWrapper";

let currentPathname = "/plan";
vi.mock("next/navigation", () => ({
  usePathname: () => currentPathname,
}));
vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    React.createElement("a", props, children),
}));

afterEach(cleanup);

describe("BottomNavWrapper 白名单", () => {
  it("仅在 /plan 与 /settings 显示底部导航", () => {
    for (const p of ["/plan", "/settings"]) {
      currentPathname = p;
      render(<BottomNavWrapper />);
      expect(screen.getByRole("navigation", { name: "主导航" })).toBeInTheDocument();
      cleanup();
    }
  });

  it("学习、练习、背纲目、主题背经、登录页均不显示底部导航", () => {
    for (const p of ["/learn", "/practice", "/outline", "/topics", "/login", "/", "/admin"]) {
      currentPathname = p;
      render(<BottomNavWrapper />);
      expect(screen.queryByRole("navigation", { name: "主导航" })).toBeNull();
      cleanup();
    }
  });
});
