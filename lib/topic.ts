/**
 * 主题系列数据模型与范围解析（纯函数，不依赖 Prisma/网络）。
 *
 * 主题的权威内容源是 content/topics/*.json（人工审校后的经节清单），
 * 由 import-topic.ts 整表重建 Topic/TopicVerse 两张静态表。
 * 这里只放可单独测试的解析与边界校验逻辑。
 */

/** 内容文件中的经节引用范围（展开时按数据库实际经节校验） */
export interface TopicVerseRef {
  bookId: number;
  chapter: number;
  from: number;
  to: number;
}

/** 一个主题的原始定义（来自 content/topics/*.json） */
export interface TopicSource {
  slug: string;
  name: string;
  summary: string;
  position: number;
  verses: TopicVerseRef[];
}

/** 一个内容文件（对应一个系列） */
export interface TopicFile {
  series: string;
  topics: TopicSource[];
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
export const MAX_TOPIC_SLUG_LENGTH = 64;
/** 单个主题展开后的经节总数上限（一次会话合理题量上限） */
export const MAX_TOPIC_VERSES = 100;

function isPositiveInt(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0;
}

/**
 * 解析并校验单个内容文件。
 * 任何字段缺失、范围非法、主题/经节重复都会抛错，避免脏数据进入目录。
 */
export function parseTopicFile(raw: unknown, fileLabel = "topics"): TopicFile {
  if (!raw || typeof raw !== "object") {
    throw new Error(`${fileLabel}: 不是有效的 JSON 对象`);
  }
  const obj = raw as Record<string, unknown>;
  const series = typeof obj.series === "string" ? obj.series.trim() : "";
  if (!series) throw new Error(`${fileLabel}: 缺少 series（所属系列）`);
  if (!Array.isArray(obj.topics) || obj.topics.length === 0) {
    throw new Error(`${fileLabel}: topics 必须是非空数组`);
  }

  const seenSlugs = new Set<string>();
  const topics: TopicSource[] = [];

  for (const [topicIdx, rawTopic] of obj.topics.entries()) {
    const t = rawTopic as Record<string, unknown> | null;
    const where = `${fileLabel} topics[${topicIdx}]`;
    if (!t || typeof t !== "object") throw new Error(`${where}: 不是对象`);

    const slug = typeof t.slug === "string" ? t.slug.trim() : "";
    if (slug.length > MAX_TOPIC_SLUG_LENGTH || !SLUG_RE.test(slug)) {
      throw new Error(`${where}: slug 非法（需 ≤${MAX_TOPIC_SLUG_LENGTH} 位的小写字母/数字/连字符）`);
    }
    if (seenSlugs.has(slug)) {
      throw new Error(`${where}: 主题 slug 重复：${slug}`);
    }
    seenSlugs.add(slug);

    const name = typeof t.name === "string" ? t.name.trim() : "";
    if (!name) throw new Error(`${where}: 缺少 name`);
    const summary = typeof t.summary === "string" ? t.summary.trim() : "";
    if (!summary) throw new Error(`${where}: 缺少 summary`);
    const position = t.position;
    if (!isPositiveInt(position)) throw new Error(`${where}: position 必须是正整数`);

    if (!Array.isArray(t.verses) || t.verses.length === 0) {
      throw new Error(`${where}: verses 必须是非空数组`);
    }

    // 按书卷+章记录已引用区间，检测区间重叠（而非只比字符串，防 1-10 与 5-8 部分重叠导致同节重复出现）
    const intervalsByChapter = new Map<string, Array<{ from: number; to: number }>>();
    const verses: TopicVerseRef[] = [];
    let totalExpanded = 0;
    for (const [refIdx, rawRef] of t.verses.entries()) {
      const r = rawRef as Record<string, unknown> | null;
      const rw = `${where} verses[${refIdx}]`;
      if (!r || typeof r !== "object") throw new Error(`${rw}: 不是对象`);
      const { bookId, chapter, from, to } = r;
      if (!isPositiveInt(bookId) || !isPositiveInt(chapter)) {
        throw new Error(`${rw}: bookId/chapter 必须是正整数`);
      }
      // to 缺省表示到 from 这一节
      const end = to === undefined ? from : to;
      if (!isPositiveInt(from) || !isPositiveInt(end)) {
        throw new Error(`${rw}: from/to 必须是正整数`);
      }
      if (end < from) throw new Error(`${rw}: to 不能小于 from`);
      if (end - from > MAX_TOPIC_RANGE_SPAN) {
        throw new Error(`${rw}: 经节范围过大（单条最多 ${MAX_TOPIC_RANGE_SPAN + 1} 节）`);
      }
      const chapterKey = `${bookId}:${chapter}`;
      const intervals = intervalsByChapter.get(chapterKey) ?? [];
      for (const prev of intervals) {
        if (from <= prev.to && prev.from <= end) {
          throw new Error(`${rw}: 经节范围重复或重叠：${bookId}:${chapter}:${prev.from}-${prev.to} 与 ${from}-${end}`);
        }
      }
      intervals.push({ from, to: end });
      intervalsByChapter.set(chapterKey, intervals);
      totalExpanded += end - from + 1;
      if (totalExpanded > MAX_TOPIC_VERSES) {
        throw new Error(`${where}: 单主题经节总数超限（最多 ${MAX_TOPIC_VERSES} 节）`);
      }
      verses.push({ bookId, chapter, from, to: end });
    }

    topics.push({ slug, name, summary, position, verses });
  }

  return { series, topics };
}

/** 单条引用最多覆盖的节数（防止一条范围把整卷拉进一个主题） */
export const MAX_TOPIC_RANGE_SPAN = 20;

/** 把连续同书卷同章同节的引用展开成逐节位置：返回 [{ chapter, verse }]，按编排顺序 */
export function expandVerseRefs(refs: TopicVerseRef[]): Array<{ bookId: number; chapter: number; verse: number }> {
  return refs.flatMap((r) => {
    const out: Array<{ bookId: number; chapter: number; verse: number }> = [];
    for (let verse = r.from; verse <= r.to; verse++) {
      out.push({ bookId: r.bookId, chapter: r.chapter, verse });
    }
    return out;
  });
}

/**
 * 把同章连续节号合并成区间显示，如 [{chapter:1,verse:16,17}] → "罗马书 1:16-17"。
 * 只合并相邻且同章的节，间隔处断开。
 */
export function formatVerseRanges(
  bookName: string,
  verses: Array<{ chapter: number; verse: number }>
): string {
  if (verses.length === 0) return bookName;
  // 同章内按节号升序合并连续区间（主题编排顺序由 TopicVerse.position 决定，展示时按节号归并）
  const byChapter = new Map<number, number[]>();
  for (const v of verses) {
    const arr = byChapter.get(v.chapter) ?? [];
    arr.push(v.verse);
    byChapter.set(v.chapter, arr);
  }
  const parts: string[] = [];
  for (const chapter of [...byChapter.keys()].sort((a, b) => a - b)) {
    const nums = [...new Set(byChapter.get(chapter)!)].sort((a, b) => a - b);
    let i = 0;
    while (i < nums.length) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      parts.push(i === j ? `${chapter}:${nums[i]}` : `${chapter}:${nums[i]}-${nums[j]}`);
      i = j + 1;
    }
  }
  return `${bookName} ${parts.join("，")}`;
}
