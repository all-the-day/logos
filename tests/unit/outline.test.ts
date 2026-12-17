import { describe, it, expect } from "vitest";
import { PASS_ACCURACY } from "@/lib/fsrs";
import {
  parseOutlineContent,
  buildTiers,
  buildTiersFromCounts,
  selectTierRows,
  groupOutlineRows,
  compareOutlineSubmission,
  stripOutlineDecor,
  MAX_OUTLINE_GROUP,
  type OutlineRow,
} from "@/lib/outline";

const row = (seq: number, level: number, content: string): OutlineRow => ({
  seq,
  level,
  content,
});

describe("parseOutlineContent 标题解析", () => {
  it("标准三段式：拆出编号、标题、经节范围", () => {
    expect(parseOutlineContent("叁\u3000称义\u3000三21～五11")).toEqual({
      numberLabel: "叁",
      title: "称义",
      rangeLabel: "三21～五11",
    });
  });

  it("单节范围：1～27 / 一1～2", () => {
    expect(parseOutlineContent("贰\u3000定罪\u30001～27")).toEqual({
      numberLabel: "贰",
      title: "定罪",
      rangeLabel: "1～27",
    });
    expect(parseOutlineContent("壹\u3000引言\u3000一1～2")).toEqual({
      numberLabel: "壹",
      title: "引言",
      rangeLabel: "一1～2",
    });
  });

  it("多位中文数范围不被截断（二19～25，四1～六7）", () => {
    expect(parseOutlineContent("十四\u3000以利沙恩典的职事\u3000二19～25，四1～六7")).toEqual({
      numberLabel: "十四",
      title: "以利沙恩典的职事",
      rangeLabel: "二19～25，四1～六7",
    });
  });

  it("接受真实纲目中的缩写、全角数字、空格与逗号范围", () => {
    const ranges = [
      "撒上一1～八22",
      "王上二12～王下二五30",
      "代上一1～九44",
      "三１～24",
      "二四  12～18",
      "二 11～20",
      "二二5，9～12",
    ];

    for (const range of ranges) {
      expect(parseOutlineContent(`壹\u3000纲目标题\u3000${range}`)).toEqual({
        numberLabel: "壹",
        title: "纲目标题",
        rangeLabel: range,
      });
    }
  });

  it("续篇条目剥掉整行括号，编号照常识别", () => {
    expect(parseOutlineContent("（二\u3000以撒的经历──续）")).toEqual({
      numberLabel: "二",
      title: "以撒的经历──续",
      rangeLabel: null,
    });
  });

  it("括号内多层嵌套：编号后的各段并入标题", () => {
    const parsed = parseOutlineContent("（三\u3000雅各的经历\u30001\u3000受对付──续）");
    expect(parsed.numberLabel).toBe("三");
    expect(parsed.title).toBe("雅各的经历\u30001\u3000受对付──续");
    expect(parsed.rangeLabel).toBeNull();
  });

  it("无编号但带范围：不把正文首段当编号", () => {
    expect(parseOutlineContent("（以扫的后代\u3000三六1～43）")).toEqual({
      numberLabel: "",
      title: "以扫的后代",
      rangeLabel: "三六1～43",
    });
  });

  it("诗篇「卷一」识别为编号", () => {
    expect(parseOutlineContent("卷一\u3000第一至四十一篇")).toEqual({
      numberLabel: "卷一",
      title: "第一至四十一篇",
      rangeLabel: null,
    });
  });

  it("末尾纯数字视为节号（第 6 层的「神格的会议　26」）", () => {
    expect(parseOutlineContent("（1）\u3000神格的会议\u300026")).toEqual({
      numberLabel: "（1）",
      title: "神格的会议",
      rangeLabel: "26",
    });
  });

  it("标题本身含破折号时保留（── 属于标题正文）", () => {
    const parsed = parseOutlineContent("壹\u3000引言──神的福音\u3000一1～17");
    expect(parsed.title).toBe("引言──神的福音");
    expect(parsed.rangeLabel).toBe("一1～17");
  });

  it("没有全角空格时整行作为标题", () => {
    expect(parseOutlineContent("指明神的家和城成为圣徒的赞美")).toEqual({
      numberLabel: "",
      title: "指明神的家和城成为圣徒的赞美",
      rangeLabel: null,
    });
  });
});

describe("stripOutlineDecor 只留可默写的字", () => {
  it("抹掉破折号、波浪号与空白", () => {
    expect(stripOutlineDecor("引言──神的福音")).toBe("引言神的福音");
    expect(stripOutlineDecor("一18～三20")).toBe("一18三20");
    expect(stripOutlineDecor(" 称 义 ")).toBe("称义");
  });
});

describe("buildTiers 档位", () => {
  it("按卷内实际层级排序，第 1 档累计该层条目数", () => {
    // 罗马书：L1 8 条、L2 31 条
    const levels = [...Array(8).fill(1), ...Array(31).fill(2)];
    expect(buildTiers(levels)).toEqual([
      { tier: 1, level: 1, count: 8 },
      { tier: 2, level: 2, count: 39 },
    ]);
  });

  it("续篇书卷（撒下从 L2 起）第 1 档仍是最粗一层", () => {
    const levels = [2, 2, 3, 4];
    expect(buildTiers(levels)[0]).toEqual({ tier: 1, level: 2, count: 2 });
    expect(buildTiers(levels)).toHaveLength(3);
  });

  it("只有一层的书卷（路得记）只有一档", () => {
    expect(buildTiers([1, 1, 1, 1, 1, 1, 1])).toEqual([{ tier: 1, level: 1, count: 7 }]);
  });

  it("buildTiersFromCounts 与 buildTiers 等价", () => {
    const levels = [1, 1, 2, 2, 3];
    expect(buildTiersFromCounts([{ level: 1, count: 2 }, { level: 2, count: 2 }, { level: 3, count: 1 }]))
      .toEqual(buildTiers(levels));
  });
});

describe("selectTierRows 按档取条目", () => {
  const rows = [
    row(1, 1, "壹\u3000甲\u3000一1～2"),
    row(2, 2, "一\u3000乙\u30001～2"),
    row(3, 3, "1\u3000丙\u30001"),
  ];
  const tiers = buildTiers(rows.map((r) => r.level));

  it("第 1 档只含最粗一层", () => {
    expect(selectTierRows(rows, tiers, 1).map((r) => r.seq)).toEqual([1]);
  });

  it("第 2 档累加更细一层，并保持文档顺序", () => {
    expect(selectTierRows(rows, tiers, 2).map((r) => r.seq)).toEqual([1, 2]);
  });

  it("越界档位返回空", () => {
    expect(selectTierRows(rows, tiers, 9)).toEqual([]);
  });
});

describe("groupOutlineRows 分批", () => {
  const titles = (r: OutlineRow) => parseOutlineContent(r.content).title;

  it("不超过上限时整组一次背完（主干整卷串背）", () => {
    const rows = Array.from({ length: 8 }, (_, i) =>
      row(i + 1, 1, `${"壹贰叁肆伍陆柒捌"[i]}\u3000第${i + 1}段\u3000一1～2`)
    );
    const groups = groupOutlineRows(rows, titles);
    expect(groups).toHaveLength(1);
    expect(groups[0].rows).toHaveLength(8);
  });

  it("超过上限按最粗层切块，相邻块贪心合并而不是切碎成两三条", () => {
    // 3 个 L1，每个带 5 个 L2 → 18 条，超过 16
    const rows: OutlineRow[] = [];
    let seq = 1;
    for (let i = 0; i < 3; i++) {
      rows.push(row(seq++, 1, `${"壹贰叁"[i]}\u3000段${i + 1}\u3000一1～2`));
      for (let j = 0; j < 5; j++) {
        rows.push(row(seq++, 2, `${"一二三四五"[j]}\u3000目${j + 1}\u30001～2`));
      }
    }
    const groups = groupOutlineRows(rows, titles);

    // 不出现只含两三条的碎组
    for (const g of groups) expect(g.rows.length).toBeGreaterThan(3);
    // 覆盖完整且顺序不变
    expect(groups.flatMap((g) => g.rows).map((r) => r.seq)).toEqual(rows.map((r) => r.seq));
  });

  it("同一层没有更细结构时按顺序平均切，不丢条", () => {
    // 27 条同一层（列王记下那种情况）
    const rows = Array.from({ length: 27 }, (_, i) =>
      row(i + 1, 2, `${i + 1}\u3000第${i + 1}段\u3000一1～2`)
    );
    const groups = groupOutlineRows(rows, titles);
    expect(groups.length).toBeGreaterThan(1);
    expect(groups.flatMap((g) => g.rows)).toHaveLength(27);
    for (const g of groups) expect(g.rows.length).toBeLessThanOrEqual(MAX_OUTLINE_GROUP);
  });

  it("单块超上限时递归下分，父条目并入第一组不丢", () => {
    // 1 个 L1 + 20 个 L2：整块 21 条超上限，按 L2 递归
    const rows: OutlineRow[] = [row(1, 1, "壹\u3000大段\u3000一1～2")];
    for (let j = 0; j < 20; j++) {
      rows.push(row(j + 2, 2, `${j + 1}\u3000细目${j + 1}\u30001～2`));
    }
    const groups = groupOutlineRows(rows, titles);
    expect(groups.length).toBeGreaterThan(1);
    expect(groups[0].rows[0].seq).toBe(1); // 父条目在第一组开头
    expect(groups.flatMap((g) => g.rows).map((r) => r.seq)).toEqual(rows.map((r) => r.seq));
  });

  it("空输入返回空数组", () => {
    expect(groupOutlineRows([], titles)).toEqual([]);
  });
});

describe("compareOutlineSubmission 逐条比对", () => {
  const rows = [
    row(1, 1, "壹\u3000引言──神的福音\u3000一1～17"),
    row(2, 1, "贰\u3000定罪\u3000一18～三20"),
    row(3, 1, "叁\u3000称义\u3000三21～五11"),
  ];

  it("全对：准确率 1，每行完整", () => {
    const r = compareOutlineSubmission("引言神的福音\n定罪\n称义", rows);
    expect(r.accuracy).toBe(1);
    expect(r.lines.every((l) => l.accuracy === 1)).toBe(true);
    expect(r.extraLines).toEqual([]);
  });

  it("只写标题正文即可：破折号与标点不影响判定", () => {
    const r = compareOutlineSubmission("引言——神的福音。\n定罪！\n称义，", rows);
    expect(r.accuracy).toBe(1);
  });

  it("顺序写反会如实判错，而不是靠字符位置蒙对", () => {
    const r = compareOutlineSubmission("定罪\n引言神的福音\n称义", rows);
    expect(r.lines[0].accuracy).toBeLessThan(1);
    expect(r.lines[1].accuracy).toBeLessThan(1);
    expect(r.lines[2].accuracy).toBe(1);
    expect(r.accuracy).toBeLessThan(1);
  });

  it("漏写一条：该行准确率 0，整体被拉低", () => {
    const r = compareOutlineSubmission("引言神的福音\n称义", rows);
    expect(r.lines[1].line).toBe("称义");
    expect(r.lines[1].accuracy).toBeLessThan(1); // 第 2 条对的是"定罪"，判错
    expect(r.lines[2].line).toBe("");
    expect(r.lines[2].accuracy).toBe(0);
    // 只背对第 1 条（6 字 / 共 10 字），远低于 90% 通过线
    expect(r.accuracy).toBeCloseTo(0.6);
    expect(r.accuracy).toBeLessThan(0.9);
  });

  it("多写的行进入 extraLines", () => {
    const r = compareOutlineSubmission("引言神的福音\n定罪\n称义\n多余的一行", rows);
    expect(r.extraLines).toEqual(["多余的一行"]);
  });

  it("空行被忽略，不影响条目对齐", () => {
    const r = compareOutlineSubmission("引言神的福音\n\n定罪\n\n称义\n", rows);
    expect(r.accuracy).toBe(1);
  });

  it("书卷缩写经节范围不计入应背标题", () => {
    const rows = [row(1, 1, "壹\u3000撒母耳的历史\u3000撒上一1～八22")];
    const result = compareOutlineSubmission("撒母耳的历史", rows);

    expect(result.accuracy).toBe(1);
    expect(result.accuracy).toBeGreaterThanOrEqual(PASS_ACCURACY);
    expect(result.lines[0].rangeLabel).toBe("撒上一1～八22");
    expect(result.lines[0].target).toBe("撒母耳的历史");
  });

  it("标题含标点时全部正确仍得 100%（标点不计入分母/漏字）", () => {
    const punctRows = [
      row(1, 1, "壹\u3000引言，神的福音\u3000一1～17"),
      row(2, 2, "一\u3000神的福音：普遍，且永远\u3000一1～17"),
      row(3, 2, "（二\u3000定罪、审判与称义——\u3000一18～三20）"),
    ];
    // 只写标题正文（去掉标点与破折号）
    const r = compareOutlineSubmission(
      "引言神的福音\n神的福音普遍且永远\n定罪审判与称义",
      punctRows
    );
    expect(r.lines.every((l) => l.accuracy === 1)).toBe(true);
    expect(r.accuracy).toBe(1);
    // 整行括号是「接上一条」容器，不是标题正文
    expect(r.lines[2].target).toBe("定罪、审判与称义");
  });

  it("标点不影响逐条通过，但写错正文仍如实扣分", () => {
    const punctRows = [row(1, 1, "壹\u3000定罪，审判\u3000一18～三20")];
    expect(compareOutlineSubmission("定罪，审判", punctRows).accuracy).toBe(1);
    expect(compareOutlineSubmission("定罪审判", punctRows).accuracy).toBe(1);
    const wrong = compareOutlineSubmission("定最，审判", punctRows);
    expect(wrong.accuracy).toBeLessThan(1);
  });

  it("组准确率按忽略标点后的标题字数加权", () => {
    const punctRows = [
      row(1, 1, "壹\u3000定罪，审判\u3000一18～三20"),
      row(2, 1, "贰\u3000神的福音\u3000四1～10"),
    ];
    // 第一行 4/4，第二行 2/4；标点不应让第一行虚增权重。
    const r = compareOutlineSubmission("定罪审判\n神的", punctRows);
    expect(r.lines.map((line) => line.accuracy)).toEqual([1, 0.5]);
    expect(r.accuracy).toBeCloseTo(0.75);
  });

  it("整行括号续篇里带经节范围也不会把范围算进标题", () => {
    const wrapped = [row(1, 1, "（二\u3000定罪、审判与称义——\u3000一18～三20）")];
    const r = compareOutlineSubmission("定罪审判与称义", wrapped);
    expect(r.accuracy).toBe(1);
  });

  it("短标题含标点时全对不会掉到 90% 以下（旧实现分母含标点会误判未通过）", () => {
    // 旧实现：target="定罪，审判"（含逗号）长 5，correct 只数到 4 → 4/5 = 80% < 90%
    const shortRows = [row(1, 1, "壹\u3000定罪，审判\u3000一18～三20")];
    const r = compareOutlineSubmission("定罪审判", shortRows);
    expect(r.accuracy).toBe(1);
    expect(r.lines[0].accuracy).toBe(1);
    expect(r.accuracy).toBeGreaterThanOrEqual(PASS_ACCURACY);
  });

  it("结果页需要的编号与范围原样带回", () => {
    const r = compareOutlineSubmission("引言神的福音", rows.slice(0, 1));
    expect(r.lines[0].numberLabel).toBe("壹");
    expect(r.lines[0].rangeLabel).toBe("一1～17");
    expect(r.lines[0].target).toBe("引言神的福音");
  });
});
