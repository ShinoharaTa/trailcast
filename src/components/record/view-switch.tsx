"use client";

import type { ThreadView } from "@/lib/record";
import { ChartIcon, ListIcon } from "@/components/ui/icons";

/**
 * スレッド詳細の最上位の切り替え「タイムライン / 記録」。仕様は docs/record-mode.md §5.3。
 *
 * タイムラインのときは固定ヘッダー (56px) の直下に貼り付く。高さ 40px で下端が top-24 (96px) に
 * 来るので、タイムラインの DateBadge (sticky top-24) とは重ならない。
 * 記録のときは貼り付かない (記録の中の「分析 / 一覧」と条件の行が貼り付く)。
 */
export function ViewSwitch({
  view,
  onChange,
}: {
  view: ThreadView;
  onChange: (view: ThreadView) => void;
}) {
  const record = view !== "timeline";
  const segClass = (active: boolean) =>
    `rounded-ctl text-ctl-sm font-bold transition ${
      active
        ? "bg-white/10 text-white ring-1 ring-inset ring-white/15"
        : "text-white/50 hover:text-white/80"
    }`;
  return (
    // タイムライン → 記録で、この行を固定ヘッダーの直下まで戻すときの目印 (scroll-mt-14)
    <div
      data-view-switch
      className={`-mx-4 mb-6 flex h-ctl-md scroll-mt-14 items-center bg-surface-950/90 px-4 backdrop-blur sm:-mx-5 sm:px-5 ${
        record ? "" : "sticky top-14 z-30"
      }`}
    >
      <div
        role="group"
        aria-label="表示"
        className="grid h-ctl-md w-full grid-cols-2 gap-1 rounded-ctl border border-line bg-fill p-0.5"
      >
        <button
          type="button"
          aria-pressed={!record}
          onClick={() => onChange("timeline")}
          className={segClass(!record)}
        >
          タイムライン
        </button>
        <button
          type="button"
          aria-pressed={record}
          // 記録は分析から開く
          onClick={() => {
            if (!record) onChange("review");
          }}
          className={segClass(record)}
        >
          記録
        </button>
      </div>
    </div>
  );
}

/** 「記録」の中のタブ「分析 / 一覧 N 件」。N は条件に合う件数 */
export function RecordTabs({
  view,
  count,
  onChange,
}: {
  view: "log" | "review";
  count: number;
  onChange: (view: "log" | "review") => void;
}) {
  const tabClass = (active: boolean) =>
    `-mb-px inline-flex items-center justify-center gap-1.5 border-b-2 text-ctl font-bold transition ${
      active
        ? "border-indigo-400 text-white"
        : "border-transparent text-white/50 hover:text-white/80"
    }`;
  return (
    <div
      role="tablist"
      aria-label="記録の表示"
      className="grid h-ctl-md grid-cols-2 border-b border-line"
    >
      <button
        type="button"
        role="tab"
        aria-selected={view === "review"}
        onClick={() => onChange("review")}
        className={tabClass(view === "review")}
      >
        <ChartIcon aria-hidden className="size-icon-sm shrink-0" />
        分析
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={view === "log"}
        onClick={() => onChange("log")}
        className={tabClass(view === "log")}
      >
        <ListIcon aria-hidden className="size-icon-sm shrink-0" />
        一覧
        <span
          className={`text-ctl-sm font-medium tabular-nums ${
            view === "log" ? "text-indigo-300" : "text-white/40"
          }`}
        >
          {count} 件
        </span>
      </button>
    </div>
  );
}
