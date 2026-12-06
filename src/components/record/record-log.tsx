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
import {
  initialFreeTagsForEdit,
  setRangeBound,
  toggleFieldOption,
} from "@/lib/fields";
import {
  EMPTY_RECORD_FILTER,
  applyRecordFilter,
  countUnrecorded,
  isPostUnrecorded,
  isRecordFilterActive,
  sortByCheckpoint,
  splitPostText,
  type RecordFilter,
} from "@/lib/record";
import { FieldFilterBar } from "@/components/ui/field-filter-bar";
import { EmptyPostsState } from "@/components/ui/fields-entry";
import { PostFieldValues, PostTags } from "@/components/ui/post-field-values";
import { EditIcon, SearchIcon } from "@/components/ui/icons";
import { Chip } from "@/components/ui/chip";
import { iconButtonClass, searchBoxClass } from "@/components/ui/ui-classes";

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
 * - 検索語と未記録は記録帳だけで効く
 * - 行の日付・タイトルを押すとタイムラインのその投稿へ移る
 * - 自分の投稿の行には編集ボタンを出し、記録帳のまま編集を開く (削除はタイムラインで行う)
 * - 並び順は絞り込みと同じく親が持つ (タイムラインとの行き来で失わない)
 */
export function RecordLog({
  posts,
  thread,
  filter,
  onFilterChange,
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
  /** 範囲の解除 (×) は下限・上限を続けて更新するので、関数での更新も受ける */
  onFilterChange: Dispatch<SetStateAction<RecordFilter>>;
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
        applyRecordFilter(posts, defs, {
          fields: filter.fields,
          tags: filter.tags,
          ranges: filter.ranges,
          unrecorded: filter.unrecorded,
          query: deferredQuery,
        }),
        sortOrder,
      ),
    [
      posts,
      defs,
      filter.fields,
      filter.tags,
      filter.ranges,
      filter.unrecorded,
      deferredQuery,
      sortOrder,
    ],
  );
  const unrecordedCount = useMemo(
    () => countUnrecorded(posts, defs),
    [posts, defs],
  );

  const update = (patch: Partial<RecordFilter>) =>
    onFilterChange({ ...filter, ...patch });
  const toggleOption = (fieldId: string, optionId: string) =>
    update({ fields: toggleFieldOption(filter.fields, fieldId, optionId) });
  const toggleTag = (key: string) =>
    update({
      tags: filter.tags.includes(key)
        ? filter.tags.filter((k) => k !== key)
        : [...filter.tags, key],
    });
  // 前の更新を引き継ぐよう関数で更新する (× で下限・上限を続けて空にするため)
  const setRange = (fieldId: string, bound: "min" | "max", raw: string) =>
    onFilterChange((prev) => ({
      ...prev,
      ranges: setRangeBound(prev.ranges, fieldId, bound, raw),
    }));
  const clearAll = () => onFilterChange(EMPTY_RECORD_FILTER);
  const filtering = isRecordFilterActive(filter);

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

  // 選択中なら件数 0 になっても解除できるように出す
  const showUnrecorded =
    defs.length > 0 && (unrecordedCount > 0 || filter.unrecorded);
  // タグから記録項目への書き換えは所有者だけ (自分の投稿が対象のとき)
  const showMigrate = defs.length > 0 && canEdit && migrateCount > 0;

  return (
    <div>
      <div className="mb-4 space-y-3">
        <label className={searchBoxClass}>
          <SearchIcon className="size-icon-sm shrink-0 text-white/30" aria-hidden />
          <input
            type="search"
            inputMode="search"
            value={filter.query}
            onChange={(e) => update({ query: e.target.value })}
            placeholder="本文・タグ・項目で探す"
            aria-label="記録を検索"
            className="min-w-0 flex-1 bg-transparent text-input text-white outline-none placeholder:text-white/30"
          />
        </label>

        <FieldFilterBar
          posts={posts}
          defs={defs}
          selection={filter.fields}
          tagKeys={filter.tags}
          ranges={filter.ranges}
          onToggleOption={toggleOption}
          onToggleTag={toggleTag}
          onRangeChange={setRange}
          onClear={() => update({ fields: {}, tags: [], ranges: {} })}
          matchedCount={rows.length}
          canEdit={canEdit}
          onEditFields={onEditFields}
          ended={Boolean(thread.endedAt)}
          hasLegacyTagGroups={(thread.tagGroups?.length ?? 0) > 0}
          tagGroups={thread.tagGroups}
          className=""
        />

        {(showUnrecorded || showMigrate) && (
          <div className="px-1">
            <div className="mb-1.5 text-meta font-medium text-white/40">
              整理
            </div>
            <div className="flex flex-wrap gap-ctl-gap">
              {showUnrecorded && (
                <Chip
                  variant="amber"
                  selected={filter.unrecorded}
                  count={unrecordedCount}
                  onClick={() => update({ unrecorded: !filter.unrecorded })}
                >
                  未記録
                </Chip>
              )}
              {showMigrate && (
                <Chip variant="dashed" count={migrateCount} onClick={onOpenMigrate}>
                  タグを記録項目に書き換え
                </Chip>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-b border-line px-0.5 text-ctl-sm text-white/40">
        <span>
          <span className="font-mono text-ctl font-bold tabular-nums text-white">
            {rows.length}
          </span>{" "}
          件
        </span>
        <span className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              onSortOrderChange((o) => (o === "desc" ? "asc" : "desc"))
            }
            className="inline-flex min-h-ctl-md items-center justify-center rounded-ctl px-3 text-indigo-300 transition hover:text-indigo-200"
          >
            {sortOrder === "desc" ? "新しい順" : "古い順"} ↕
          </button>
          {filtering && (
            <button
              type="button"
              onClick={clearAll}
              className="inline-flex min-h-ctl-md min-w-ctl-md items-center justify-center rounded-ctl px-3 text-indigo-300 transition hover:text-indigo-200"
            >
              クリア
            </button>
          )}
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-white/30">条件に合う記録はありません</p>
          <button
            type="button"
            onClick={clearAll}
            className="mt-1 inline-flex min-h-ctl-md items-center px-3 text-ctl text-indigo-400 hover:underline"
          >
            クリア
          </button>
        </div>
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
