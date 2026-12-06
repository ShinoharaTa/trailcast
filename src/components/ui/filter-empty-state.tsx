"use client";

import { Chip } from "@/components/ui/chip";
import type { FilterCondition } from "@/lib/record-conditions";

/**
 * 絞り込みで 0 件になったときの表示。外すと件数が戻る条件を最大 2 つ提案する
 * (relaxSuggestions)。どれを外しても 0 件なら「すべて解除」だけ
 */
export function FilterEmptyState({
  message,
  totalCount,
  suggestions,
  onRelax,
  onClear,
}: {
  message: string;
  totalCount: number;
  suggestions: { condition: FilterCondition; count: number }[];
  onRelax: (c: FilterCondition) => void;
  onClear: () => void;
}) {
  return (
    <div className="flex flex-col items-center px-2 py-12 text-center">
      <p className="text-white/40">{message}</p>
      <p className="mt-1 text-ctl-sm tabular-nums text-white/30">
        {totalCount} 件中 0 件
      </p>
      {suggestions.length > 0 && (
        // 右下の FAB と重ならないよう、FAB の幅＋画面端からの距離ぶん右を空ける
        <div className="mt-5 flex w-full flex-col items-center gap-ctl-gap pr-[calc(var(--spacing-fab)+var(--spacing-fab-inset))]">
          {suggestions.map(({ condition, count }) => (
            <Chip key={condition.key} onClick={() => onRelax(condition)}>
              {/* 長い条件は名前の部分だけ省略し、「を外す → N 件」は残す */}
              <span className="flex min-w-0">
                <span className="min-w-0 truncate">「{condition.label}</span>
                <span className="shrink-0">
                  」を外す → <span className="tabular-nums">{count}</span> 件
                </span>
              </span>
            </Chip>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={onClear}
        className="mt-3 inline-flex min-h-ctl-md items-center px-3 text-ctl text-indigo-300 transition hover:text-indigo-200"
      >
        すべて解除
      </button>
    </div>
  );
}
