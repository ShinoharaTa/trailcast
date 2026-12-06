"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Chip, RemovableChip } from "@/components/ui/chip";
import { FilterIcon, SearchIcon } from "@/components/ui/icons";
import { fitChipCount, type FilterCondition } from "@/lib/record-conditions";

/**
 * 閉じた絞り込みの行 (記録・タイムライン)。仕様は docs/record-mode.md §4.3。
 * 条件 0 は 1 段 (「絞り込む」→ 件数)。条件があるときは 2 段で、1 段目に「絞り込む（N）」・件数・解除、
 * 2 段目に条件チップを全幅で並べる (FilterChipRow)。
 * 記録では 1 段目だけを貼り付けるので、showChips={false} で 2 段目を外し、チップの段は別に置く
 */
export function FilterSummaryRow({
  conditions,
  matchedCount,
  totalCount,
  onOpen,
  onRemove,
  onClear,
  showChips = true,
  anchor = true,
  className = "",
}: {
  conditions: FilterCondition[];
  matchedCount: number;
  totalCount: number;
  onOpen: () => void;
  onRemove: (c: FilterCondition) => void;
  onClear: () => void;
  /** false なら 1 段目だけ (条件チップの段を出さない) */
  showChips?: boolean;
  /** false なら「N 件を表示」で送る先の目印 (data-filter-summary) を付けない */
  anchor?: boolean;
  className?: string;
}) {
  const active = conditions.length > 0;

  return (
    // 「N 件を表示」で閉じたら、この行を表示切り替え (下端 top-24) の直下まで送る
    <div
      data-filter-summary={anchor ? "" : undefined}
      className={`flex flex-col gap-ctl-gap border-b border-line py-2 ${
        anchor ? "scroll-mt-24" : ""
      } ${className}`}
    >
      <div className="flex items-center gap-ctl-gap">
        <button
          type="button"
          onClick={onOpen}
          aria-haspopup="dialog"
          aria-label={active ? `絞り込む（${conditions.length} 件の条件）` : undefined}
          className={`inline-flex h-ctl-md shrink-0 items-center gap-1.5 rounded-full border px-ctl-px text-ctl font-bold transition ${
            active
              ? "border-line-on bg-fill-on text-indigo-100"
              : "border-line bg-fill text-white/70 hover:bg-white/10"
          }`}
        >
          <FilterIcon aria-hidden className="size-icon-sm shrink-0" />
          {/* 条件があるときはアイコンと件数だけにする (条件チップは 2 段目) */}
          {active ? (
            <span className="inline-flex h-icon-md min-w-icon-md items-center justify-center rounded-full bg-indigo-500 px-1 text-ctl-sm tabular-nums text-white">
              {conditions.length}
            </span>
          ) : (
            "絞り込む"
          )}
        </button>

        <span className="ml-auto shrink-0 text-ctl-sm text-white/40">
          {active ? (
            <>
              <span className="font-bold tabular-nums text-white">{matchedCount}</span>
              <span className="tabular-nums">/{totalCount}</span> 件
            </>
          ) : (
            <>
              <span className="font-bold tabular-nums text-white/70">{totalCount}</span> 件
            </>
          )}
        </span>
        {active && (
          <button
            type="button"
            onClick={onClear}
            className="-mr-2 inline-flex min-h-ctl-md shrink-0 items-center px-2 text-ctl-sm font-medium text-indigo-300 transition hover:text-indigo-200"
          >
            解除
          </button>
        )}
      </div>

      {/* 条件があるときだけ 2 段目に全幅で並べる */}
      {showChips && active && (
        <FilterChipRow conditions={conditions} onOpen={onOpen} onRemove={onRemove} />
      )}
    </div>
  );
}

/**
 * 条件チップの段。入りきらない条件は途中で切らず「+N」にまとめる。
 * チップの本体と「+N」はシートを開き、× はその条件だけを外す
 */
export function FilterChipRow({
  conditions,
  onOpen,
  onRemove,
  className = "",
}: {
  conditions: FilterCondition[];
  onOpen: () => void;
  onRemove: (c: FilterCondition) => void;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  // 計測前は 1 個＋「+N」
  const [fit, setFit] = useState(1);

  // 見えない列に全チップと「+N」を描いて幅を取り、列の幅に入る数を決める
  useLayoutEffect(() => {
    const list = listRef.current;
    const measure = measureRef.current;
    if (!list || !measure) return;
    const compute = () => {
      const items = Array.from(measure.children) as HTMLElement[];
      const plus = items.pop();
      const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
      setFit(
        fitChipCount(
          items.map((el) => el.getBoundingClientRect().width),
          list.clientWidth,
          gap,
          plus?.getBoundingClientRect().width ?? 0,
        ),
      );
    };
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(list);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [conditions]);

  const shown = conditions.slice(0, fit);
  const hidden = conditions.length - shown.length;

  const renderChip = (c: FilterCondition, measuring = false) => (
    <RemovableChip
      key={c.key}
      label={
        // 項目名は小さく薄くして値を優先する。長いときは値の末尾から省略される
        c.fieldLabel !== undefined ? (
          <>
            <span className="text-ctl-sm font-normal text-indigo-200/60">
              {c.fieldLabel}
            </span>{" "}
            {c.label.slice(c.fieldLabel.length + 1)}
          </>
        ) : (
          c.label
        )
      }
      icon={
        c.kind === "query" ? (
          <SearchIcon aria-hidden className="size-icon-sm shrink-0 text-indigo-300" />
        ) : undefined
      }
      onClick={onOpen}
      onRemove={() => onRemove(c)}
      removeLabel={`${c.label} の条件を外す`}
      className={measuring ? "shrink-0" : "min-w-0"}
    />
  );

  return (
    <div className={`relative min-w-0 overflow-hidden ${className}`}>
      <div
        ref={listRef}
        className="flex h-ctl-md min-w-0 items-center gap-ctl-gap overflow-hidden"
      >
        {shown.map((c) => renderChip(c))}
        {hidden > 0 && (
          <Chip
            size="sm"
            variant="dashed"
            onClick={onOpen}
            aria-label={`ほか ${hidden} 件の条件を見る`}
          >
            +{hidden}
          </Chip>
        )}
      </div>
      {/* 幅の計測用。最後の子は「+N」(桁の多い側で測る) */}
      <div
        ref={measureRef}
        aria-hidden
        inert
        className="invisible absolute left-0 top-0 flex w-max items-center gap-ctl-gap"
      >
        {conditions.map((c) => renderChip(c, true))}
        <Chip size="sm" variant="dashed" tabIndex={-1}>
          +{conditions.length}
        </Chip>
      </div>
    </div>
  );
}
