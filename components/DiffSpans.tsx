import type { DiffSegment } from "@/lib/compare";

/**
 * 差异分段渲染：正确=绿、错字=删除线红、漏字=橙底、多字=红底。
 *
 * 经文比对与纲目比对共用，避免两地各写一套配色后逐渐漂移。
 * 颜色之外还有删除线/底色等形态差异，不单靠颜色传达信息。
 */
export default function DiffSpans({ segments }: { segments: DiffSegment[] }) {
  return (
    <>
      {segments.map((seg, i) => {
        switch (seg.tag) {
          case "correct":
            return <span key={i} className="text-green-600">{seg.text}</span>;
          case "wrong":
            return <span key={i} className="text-red-500 line-through">{seg.original}</span>;
          case "missing":
            return <span key={i} className="text-orange-400 bg-orange-50 px-0.5">{seg.text}</span>;
          case "extra":
            return <span key={i} className="text-red-400 bg-red-50 px-0.5">{seg.text}</span>;
        }
      })}
    </>
  );
}
