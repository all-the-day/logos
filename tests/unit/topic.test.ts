import { describe, it, expect } from "vitest";
import {
  parseTopicFile,
  expandVerseRefs,
  formatVerseRanges,
  MAX_TOPIC_RANGE_SPAN,
  MAX_TOPIC_VERSES,
  MAX_TOPIC_SLUG_LENGTH,
} from "@/lib/topic";

const validFile = {
  series: "信仰基要",
  topics: [
    {
      slug: "gospel",
      name: "福音",
      summary: "认识福音",
      position: 1,
      verses: [{ bookId: 45, chapter: 1, from: 16, to: 17 }],
    },
  ],
};

describe("parseTopicFile 主题内容校验", () => {
  it("解析合法内容文件", () => {
    const parsed = parseTopicFile(validFile, "demo.json");
    expect(parsed.series).toBe("信仰基要");
    expect(parsed.topics).toHaveLength(1);
    expect(parsed.topics[0]).toMatchObject({ slug: "gospel", name: "福音", position: 1 });
    expect(parsed.topics[0].verses).toEqual([{ bookId: 45, chapter: 1, from: 16, to: 17 }]);
  });

  it("to 缺省表示只取 from 这一节", () => {
    const parsed = parseTopicFile({
      series: "s",
      topics: [{ slug: "x", name: "n", summary: "m", position: 1, verses: [{ bookId: 45, chapter: 1, from: 5 }] }],
    });
    expect(parsed.topics[0].verses[0]).toEqual({ bookId: 45, chapter: 1, from: 5, to: 5 });
  });

  it("拒绝缺失 series / topics", () => {
    expect(() => parseTopicFile({}, "x")).toThrow(/series/);
    expect(() => parseTopicFile({ series: "s" }, "x")).toThrow(/topics/);
  });

  it("拒绝非法 slug、缺 name/summary、非正 position", () => {
    const bad = (patch: Record<string, unknown>) =>
      parseTopicFile({ series: "s", topics: [{ ...validFile.topics[0], ...patch }] }, "x");
    expect(() => bad({ slug: "Bad Slug" })).toThrow(/slug/);
    expect(() => bad({ name: "" })).toThrow(/name/);
    expect(() => bad({ summary: "" })).toThrow(/summary/);
    expect(() => bad({ position: 0 })).toThrow(/position/);
  });

  it("拒绝非法范围：to < from、超过最大跨度、范围重复", () => {
    const bad = (verses: unknown[]) =>
      parseTopicFile({ series: "s", topics: [{ ...validFile.topics[0], verses }] }, "x");
    expect(() => bad([{ bookId: 45, chapter: 1, from: 5, to: 2 }])).toThrow(/to 不能小于 from/);
    expect(() =>
      bad([{ bookId: 45, chapter: 1, from: 1, to: MAX_TOPIC_RANGE_SPAN + 2 }])
    ).toThrow(/范围过大/);
    expect(() =>
      bad([
        { bookId: 45, chapter: 1, from: 16, to: 17 },
        { bookId: 45, chapter: 1, from: 16, to: 17 },
      ])
    ).toThrow(/重复/);
  });

  it("拒绝同一文件内主题 slug 重复", () => {
    expect(() =>
      parseTopicFile({
        series: "s",
        topics: [validFile.topics[0], { ...validFile.topics[0] }],
      }, "x")
    ).toThrow(/slug 重复/);
  });

  it("拒绝区间部分重叠（不同字符串但共享同一节）", () => {
    expect(() =>
      parseTopicFile({
        series: "s",
        topics: [{
          ...validFile.topics[0],
          verses: [
            { bookId: 45, chapter: 1, from: 1, to: 10 },
            { bookId: 45, chapter: 1, from: 5, to: 8 },
          ],
        }],
      }, "x")
    ).toThrow(/重叠/);
    // 不同章的相同节号区间不算重叠
    const ok = parseTopicFile({
      series: "s",
      topics: [{
        ...validFile.topics[0],
        verses: [
          { bookId: 45, chapter: 1, from: 1, to: 3 },
          { bookId: 45, chapter: 2, from: 1, to: 3 },
        ],
      }],
    }, "x");
    expect(ok.topics[0].verses).toHaveLength(2);
  });

  it("拒绝单主题总节数超限与超长 slug，边界值本身合法", () => {
    const verses = Array.from({ length: 5 }, (_, i) => ({
      bookId: 45,
      chapter: i + 1,
      from: 1,
      to: MAX_TOPIC_RANGE_SPAN + 1, // 每条 21 节，5 条 = 105 > 100
    }));
    expect(() =>
      parseTopicFile({ series: "s", topics: [{ ...validFile.topics[0], verses }] }, "x")
    ).toThrow(/总数超限/);

    const exactVerses = Array.from({ length: 5 }, (_, i) => ({
      bookId: 45,
      chapter: i + 1,
      from: 1,
      to: 20,
    }));
    expect(exactVerses.length * 20).toBeLessThanOrEqual(MAX_TOPIC_VERSES);
    expect(
      parseTopicFile({ series: "s", topics: [{ ...validFile.topics[0], verses: exactVerses }] }, "x")
        .topics[0].verses
    ).toHaveLength(5);

    const longSlug = "a".repeat(MAX_TOPIC_SLUG_LENGTH + 1);
    expect(() =>
      parseTopicFile({ series: "s", topics: [{ ...validFile.topics[0], slug: longSlug }] }, "x")
    ).toThrow(/slug/);
    expect(
      parseTopicFile(
        { series: "s", topics: [{ ...validFile.topics[0], slug: "a".repeat(MAX_TOPIC_SLUG_LENGTH) }] },
        "x"
      ).topics[0].slug
    ).toHaveLength(MAX_TOPIC_SLUG_LENGTH);
  });

  it("拒绝 topics 数组元素为非对象", () => {
    expect(() => parseTopicFile({ series: "s", topics: ["bad"] }, "x")).toThrow(/不是对象/);
    expect(() =>
      parseTopicFile({ series: "s", topics: [{ ...validFile.topics[0], verses: [null] }] }, "x")
    ).toThrow(/不是对象/);
  });
});

describe("expandVerseRefs 展开范围", () => {
  it("按 from..to 逐节展开并保留编排顺序", () => {
    const expanded = expandVerseRefs([
      { bookId: 45, chapter: 1, from: 16, to: 17 },
      { bookId: 45, chapter: 1, from: 15, to: 15 },
    ]);
    expect(expanded).toEqual([
      { bookId: 45, chapter: 1, verse: 16 },
      { bookId: 45, chapter: 1, verse: 17 },
      { bookId: 45, chapter: 1, verse: 15 },
    ]);
  });
});

describe("formatVerseRanges 引用区间展示", () => {
  it("同章连续节号合并为区间", () => {
    expect(
      formatVerseRanges("罗马书", [
        { chapter: 1, verse: 16 },
        { chapter: 1, verse: 17 },
        { chapter: 1, verse: 15 },
      ])
    ).toBe("罗马书 1:15-17");
  });

  it("间隔与跨章分开显示", () => {
    expect(
      formatVerseRanges("罗马书", [
        { chapter: 1, verse: 16 },
        { chapter: 2, verse: 1 },
      ])
    ).toBe("罗马书 1:16，2:1");
  });

  it("重复节去重且按章升序", () => {
    expect(
      formatVerseRanges("罗马书", [
        { chapter: 3, verse: 22 },
        { chapter: 1, verse: 16 },
        { chapter: 1, verse: 16 },
      ])
    ).toBe("罗马书 1:16，3:22");
  });
});
