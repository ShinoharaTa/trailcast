"use client";

import { useMemo, type Dispatch, type SetStateAction } from "react";
import type {
  FieldDef,
  PostWithMeta,
  ThreadSortOrder,
  ThreadWithMeta,
} from "@/lib/types";
import { initialFreeTagsForEdit, toggleFieldOption } from "@/lib/fields";
import {
  isPostUnrecorded,
  sortByCheckpoint,
  splitPostText,
  type RecordFilter,
} from "@/lib/record";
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
 * 記録の一覧。仕様は docs/record-mode.md §5.3。
 *
 * - 絞り込み・件数・0 件の表示は親 (RecordPanel) が持ち、ここは絞り込み済みの rows を並べるだけ
 * - 行の日付・タイトルを押すとタイムラインのその投稿へ移る
 * - 自分の投稿の行には編集ボタンを出し、一覧のまま編集を開く (削除はタイムラインで行う)
 * - 並び順は絞り込みと同じく親が持つ (タイムラインとの行き来で失わない)
 */
export function RecordLog({
  rows: filteredRows,
  thread,
  filter,
  onFilterChange,
  onOpenPost,
  sortOrder,
  onSortOrderChange,
  canManagePost,
  onEditPost,
  canEdit = false,
  migrateCount = 0,
  onOpenMigrate,
}: {
  /** 絞り込み済みの投稿 (並び順は問わない) */
  rows: PostWithMeta[];
  thread: ThreadWithMeta;
  /** 行の値チップ・タグの強調と、押したときの切り替えに使う */
  filter: RecordFilter;
  onFilterChange: Dispatch<SetStateAction<RecordFilter>>;
  onOpenPost: (uri: string) => void;
  sortOrder: ThreadSortOrder;
  onSortOrderChange: Dispatch<SetStateAction<ThreadSortOrder>>;
  /** 編集できる投稿か (自分の repo にあるか)。タイムラインと同じ判定を渡す */
  canManagePost?: (post: PostWithMeta) => boolean;
  onEditPost?: (post: PostWithMeta) => void;
  canEdit?: boolean;
  /** タグから記録項目へ書き換えられる自分の投稿の件数 (#62) */
  migrateCount?: number;
  onOpenMigrate?: () => void;
}) {
  const defs = thread.fields ?? NO_FIELDS;
  const rows = useMemo(
    () => sortByCheckpoint(filteredRows, sortOrder),
    [filteredRows, sortOrder],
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

  // タグから記録項目への書き換えは所有者だけ (自分の投稿が対象のとき)
  const showMigrate = defs.length > 0 && canEdit && migrateCount > 0;

  return (
    <div>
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
                {/* 値の続きにタグを並べ、折り返しの段数を減らす (#137)。どちらも無ければ余白も出さない */}
                <div className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
                  <PostFieldValues
                    post={post}
                    defs={defs}
                    selection={filter.fields}
                    onToggleOption={toggleOption}
                    compact
                  />
                  <PostTags
                    tags={initialFreeTagsForEdit(post, defs)}
                    selectedKeys={filter.tags}
                    onToggle={toggleTag}
                    compact
                  />
                </div>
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
    </div>
  );
}
