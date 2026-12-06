"use client";

import {
  useDeferredValue,
  useMemo,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  FieldDef,
  PostWithMeta,
  ThreadSortOrder,
  ThreadWithMeta,
} from "@/lib/types";
import type { FieldSelection } from "@/lib/fields";
import { applyRecordFilter, type RecordFilter } from "@/lib/record";
import {
  clearConditions,
  filterConditions,
  relaxSuggestions,
  removeCondition,
  type FilterCondition,
} from "@/lib/record-conditions";
import { RecordTabs } from "@/components/record/view-switch";
import { RecordLog } from "@/components/record/record-log";
import { RecordReview } from "@/components/record/record-review";
import { EmptyPostsState } from "@/components/ui/fields-entry";
import { FilterEmptyState } from "@/components/ui/filter-empty-state";
import {
  FilterChipRow,
  FilterSummaryRow,
} from "@/components/ui/filter-summary-row";

/** thread.fields が無いときの defs。毎 render で新しい配列を作らず参照を固定する */
const NO_FIELDS: FieldDef[] = [];

/**
 * 記録 (分析・一覧)。仕様は #140 の B 案 §3.1〜§3.3。
 *
 * - 絞り込み (期間を含む) はタイムラインと同じ filter を共有し、rows をここで 1 度だけ作って
 *   分析と一覧に渡す。条件・0 件の提案もここで作る
 * - 「分析 / 一覧 N 件」と条件の 1 段目を固定ヘッダーの直下に貼り付ける。
 *   条件チップの段は貼り付けずに流す (畳む state を持たない)
 * - 先頭の目印 [data-record-top] は、親が記録の先頭へ戻すときに使う
 */
export function RecordPanel({
  posts,
  thread,
  view,
  onViewChange,
  filter,
  onFilterChange,
  now,
  onOpenFilter,
  tagNames,
  onOpenPost,
  sortOrder,
  onSortOrderChange,
  canManagePost,
  onEditPost,
  canEdit = false,
  onEditFields,
  migrateCount = 0,
  onOpenMigrate,
  onJumpToLog,
}: {
  /** 絞り込み前の全投稿 (並び順は問わない) */
  posts: PostWithMeta[];
  thread: ThreadWithMeta;
  view: "log" | "review";
  /** タブの切り替え。親で view を変え、記録の先頭へ戻す */
  onViewChange: (view: "log" | "review") => void;
  filter: RecordFilter;
  onFilterChange: Dispatch<SetStateAction<RecordFilter>>;
  /** 期間の基準時刻 (親で 1 度だけ作ったもの) */
  now: Date;
  /** 絞り込みシートを開く */
  onOpenFilter: () => void;
  /** tagKey → 表示名 (条件チップの名前) */
  tagNames: ReadonlyMap<string, string>;
  onOpenPost: (uri: string) => void;
  sortOrder: ThreadSortOrder;
  onSortOrderChange: Dispatch<SetStateAction<ThreadSortOrder>>;
  /** 編集できる投稿か (自分の repo にあるか)。タイムラインと同じ判定を渡す */
  canManagePost?: (post: PostWithMeta) => boolean;
  onEditPost?: (post: PostWithMeta) => void;
  canEdit?: boolean;
  onEditFields?: () => void;
  /** タグから記録項目へ書き換えられる自分の投稿の件数 (#62) */
  migrateCount?: number;
  onOpenMigrate?: () => void;
  /** 分析の分布の棒から、その選択肢だけで絞った一覧へ移る */
  onJumpToLog: (next: { fields: FieldSelection }) => void;
}) {
  const defs = thread.fields ?? NO_FIELDS;
  // 入力のたびに組み直すと重くなるので、検索語の反映は遅らせる
  const deferredQuery = useDeferredValue(filter.query);

  // filter 全体を deps にすると、入力のたびに (query だけ変わっても) 組み直してしまう
  const rows = useMemo(
    () =>
      applyRecordFilter(
        posts,
        defs,
        {
          fields: filter.fields,
          tags: filter.tags,
          ranges: filter.ranges,
          period: filter.period,
          unrecorded: filter.unrecorded,
          query: deferredQuery,
        },
        { now },
      ),
    [
      posts,
      defs,
      filter.fields,
      filter.tags,
      filter.ranges,
      filter.period,
      filter.unrecorded,
      deferredQuery,
      now,
    ],
  );
  // 条件・提案も rows と同じく遅らせた検索語で組む
  const deferredFilter = useMemo(
    () => ({ ...filter, query: deferredQuery }),
    [filter, deferredQuery],
  );
  const conditions = useMemo(
    () => filterConditions(deferredFilter, defs, tagNames, { now }),
    [deferredFilter, defs, tagNames, now],
  );
  const suggestions = useMemo(
    () =>
      rows.length === 0 && posts.length > 0
        ? relaxSuggestions(posts, defs, deferredFilter, tagNames, { now })
        : [],
    [rows.length, posts, defs, deferredFilter, tagNames, now],
  );

  // 解除は期間も外す
  const clearAll = () => onFilterChange((prev) => clearConditions(prev));
  const removeOne = (c: FilterCondition) =>
    onFilterChange((prev) => removeCondition(prev, c));

  if (posts.length === 0) {
    return (
      <EmptyPostsState
        defsCount={defs.length}
        hasLegacyTagGroups={(thread.tagGroups?.length ?? 0) > 0}
        canEdit={canEdit}
        ended={Boolean(thread.endedAt)}
        onEditFields={onEditFields}
      />
    );
  }

  return (
    <div>
      {/* 記録の先頭。タブの切り替え・「N 件を表示」でここを固定ヘッダーの直下まで戻す */}
      <div data-record-top className="scroll-mt-14" />

      {/* 「分析 / 一覧」と条件の 1 段目だけを貼り付ける (40 + 56 + 下線 1 = 97px) */}
      <div className="sticky top-14 z-20 -mx-4 bg-surface-950/90 px-4 backdrop-blur sm:-mx-5 sm:px-5">
        <RecordTabs view={view} count={rows.length} onChange={onViewChange} />
        <FilterSummaryRow
          conditions={conditions}
          matchedCount={rows.length}
          totalCount={posts.length}
          onOpen={onOpenFilter}
          onRemove={removeOne}
          onClear={clearAll}
          showChips={false}
          anchor={false}
        />
      </div>

      {/* 条件チップの段は貼り付けない。スクロールで流れる */}
      {conditions.length > 0 && (
        <FilterChipRow
          conditions={conditions}
          onOpen={onOpenFilter}
          onRemove={removeOne}
          className="border-b border-line py-2"
        />
      )}

      {rows.length === 0 ? (
        <FilterEmptyState
          message="条件に合う記録はありません"
          totalCount={posts.length}
          suggestions={suggestions}
          onRelax={removeOne}
          onClear={clearAll}
        />
      ) : view === "review" ? (
        <div className="pt-4">
          <RecordReview
            rows={rows}
            thread={thread}
            period={filter.period}
            now={now}
            onJumpToLog={onJumpToLog}
          />
        </div>
      ) : (
        <RecordLog
          rows={rows}
          thread={thread}
          filter={filter}
          onFilterChange={onFilterChange}
          onOpenPost={onOpenPost}
          sortOrder={sortOrder}
          onSortOrderChange={onSortOrderChange}
          canManagePost={canManagePost}
          onEditPost={onEditPost}
          canEdit={canEdit}
          migrateCount={migrateCount}
          onOpenMigrate={onOpenMigrate}
        />
      )}
    </div>
  );
}
