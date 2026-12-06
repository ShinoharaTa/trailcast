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
import { initialFreeTagsForEdit, toggleFieldOption } from "@/lib/fields";
import {
  applyRecordFilter,
  isPostUnrecorded,
  sortByCheckpoint,
  splitPostText,
  type RecordFilter,
} from "@/lib/record";
import {
  clearConditions,
  filterConditions,
  relaxSuggestions,
  removeCondition,
} from "@/lib/record-conditions";
import { EmptyPostsState } from "@/components/ui/fields-entry";
import { FilterEmptyState } from "@/components/ui/filter-empty-state";
import { FilterSummaryRow } from "@/components/ui/filter-summary-row";
import { PostFieldValues, PostTags } from "@/components/ui/post-field-values";
import { EditIcon } from "@/components/ui/icons";
import { Chip } from "@/components/ui/chip";
import { iconButtonClass } from "@/components/ui/ui-classes";

/** thread.fields が無いときの defs。毎 render で新しい配列を作らず参照を固定する */
const NO_FIELDS: FieldDef[] = [];

function photoCount(post: PostWithMeta): number {
  return post.imageUrls?.length || post.images?.length || 0;
}

/** 行の左に出す日付。不正な日付は null */
function dateParts(iso: string): { md: string; year: string } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return {
    md: `${d.getMonth() + 1}/${d.getDate()}`,
    year: String(d.getFullYear()),
  };
}

/** 編集ボタンの aria-label。本文が無い投稿 (タイトルが置き換え文言) は日付で示す */
function editLabel(
  post: PostWithMeta,
  title: string,
  date: { md: string; year: string } | null,
): string {
  if ((post.text ?? "").trim()) return `「${title}」を編集`;
  return date ? `${date.year}/${date.md} の記録を編集` : "記録を編集";
}

/**
 * 記録帳パネル。仕様は docs/record-mode.md §5.3。
 *
 * - 絞り込み (項目・範囲・自由タグ) はタイムラインと同じ filter を共有する
 * - 期間・検索語・未記録は記録帳・ふりかえりだけで効く
 * - 絞り込みは閉じた 1 行だけを出し、条件はシート (親が持つ FilterSheet) で選ぶ
 * - 行の日付・タイトルを押すとタイムラインのその投稿へ移る
 * - 自分の投稿の行には編集ボタンを出し、記録帳のまま編集を開く (削除はタイムラインで行う)
 * - 並び順は絞り込みと同じく親が持つ (タイムラインとの行き来で失わない)
 */
export function RecordLog({
  posts,
  thread,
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
}: {
  /** 絞り込み前の全投稿 (並び順は問わない) */
  posts: PostWithMeta[];
  thread: ThreadWithMeta;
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
}) {
  const defs = thread.fields ?? NO_FIELDS;
  // 入力のたびに一覧を組み直すと重くなるので、検索語の反映は遅らせる
  const deferredQuery = useDeferredValue(filter.query);

  // filter 全体を deps にすると、入力のたびに (query だけ変わっても) 組み直してしまう
  const rows = useMemo(
    () =>
      sortByCheckpoint(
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
        sortOrder,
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
      sortOrder,
    ],
  );
  // 条件・提案も一覧と同じく遅らせた検索語で組む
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

  const toggleOption = (fieldId: string, optionId: string) =>
    onFilterChange((prev) => ({
      ...prev,
      fields: toggleFieldOption(prev.fields, fieldId, optionId),
    }));
  const toggleTag = (key: string) =>
    onFilterChange((prev) => ({
      ...prev,
      tags: prev.tags.includes(key)
        ? prev.tags.filter((k) => k !== key)
        : [...prev.tags, key],
    }));
  const clearAll = () => onFilterChange((prev) => clearConditions(prev));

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

  // タグから記録項目への書き換えは所有者だけ (自分の投稿が対象のとき)
  const showMigrate = defs.length > 0 && canEdit && migrateCount > 0;

  return (
    <div>
      <FilterSummaryRow
        conditions={conditions}
        matchedCount={rows.length}
        totalCount={posts.length}
        onOpen={onOpenFilter}
        onRemove={(c) => onFilterChange((prev) => removeCondition(prev, c))}
        onClear={clearAll}
      />

      {showMigrate && (
        <div className="pt-3">
          <Chip variant="dashed" count={migrateCount} onClick={onOpenMigrate}>
            タグを記録項目に書き換え
          </Chip>
        </div>
      )}

      <div className="flex items-center justify-end px-0.5 text-ctl-sm">
        <button
          type="button"
          onClick={() =>
            onSortOrderChange((o) => (o === "desc" ? "asc" : "desc"))
          }
          className="-mr-3 inline-flex min-h-ctl-md items-center justify-center rounded-ctl px-3 text-indigo-300 transition hover:text-indigo-200"
        >
          {sortOrder === "desc" ? "新しい順" : "古い順"} ↕
        </button>
      </div>

      {rows.length === 0 ? (
        <FilterEmptyState
          message="条件に合う記録はありません"
          totalCount={posts.length}
          suggestions={suggestions}
          onRelax={(c) => onFilterChange((prev) => removeCondition(prev, c))}
          onClear={clearAll}
        />
      ) : (
        <ul>
          {rows.map((post) => {
            const date = dateParts(post.checkpointAt);
            const { title, note } = splitPostText(post.text);
            const photos = photoCount(post);
            const unrecorded = isPostUnrecorded(post, defs);
            return (
              <li
                key={post.uri}
                className="grid grid-cols-[62px_1fr] gap-x-3 border-b border-line-subtle px-0.5 py-3"
              >
                <button
                  type="button"
                  onClick={() => onOpenPost(post.uri)}
                  title="タイムラインで見る"
                  className="self-start text-left font-mono text-ctl-sm text-white/50 transition hover:text-white/80"
                >
                  {date ? (
                    <>
                      {date.md}
                      <span className="block text-meta text-white/30">
                        {date.year}
                      </span>
                    </>
                  ) : (
                    "—"
                  )}
                </button>
                <div className="min-w-0">
                  <div className="flex items-start gap-1">
                    {/* 当たり判定はタイトル＋下の値との間隔 (mt-2) まで。下の値・タグと重ならない */}
                    <button
                      type="button"
                      onClick={() => onOpenPost(post.uri)}
                      className="tap-target block min-w-0 flex-1 text-left text-ctl font-semibold text-white/90 transition [--tap-target-h:calc(100%+--spacing(2))] hover:text-white"
                    >
                      <span className="block truncate">{title}</span>
                    </button>
                    {onEditPost && canManagePost?.(post) && (
                      // タップ領域 40px。負の margin で行の高さ (タイトル 1 行の 20px) は変えない
                      <button
                        type="button"
                        onClick={() => onEditPost(post)}
                        aria-label={editLabel(post, title, date)}
                        className={`-my-2.5 ${iconButtonClass} text-white/40 hover:bg-white/5 hover:text-white/80`}
                      >
                        <EditIcon className="size-icon-sm" />
                      </button>
                    )}
                  </div>
                  {note && (
                    <p className="mt-0.5 line-clamp-2 whitespace-pre-line text-ctl-sm text-white/40">
                      {note}
                    </p>
                  )}
                  <PostFieldValues
                    post={post}
                    defs={defs}
                    selection={filter.fields}
                    onToggleOption={toggleOption}
                    className="mt-2"
                  />
                  <PostTags
                    tags={initialFreeTagsForEdit(post, defs)}
                    selectedKeys={filter.tags}
                    onToggle={toggleTag}
                    className="mt-2"
                  />
                  {(photos > 0 || unrecorded) && (
                    <div className="mt-1.5 flex items-center gap-2 text-meta">
                      {photos > 0 && (
                        <span className="text-white/40">写真 {photos}</span>
                      )}
                      {unrecorded && (
                        <span className="text-amber-300">
                          未記録
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
