"use client";

import { useId, useMemo, useState } from "react";
import type { FieldDef, PostWithMeta, TagGroup } from "@/lib/types";
import {
  FIELD_UNSET,
  effectiveRange,
  fieldFilterGroups,
  formatRangeBound,
  freeTagChips,
  groupFreeTagChips,
  hasRangeInput,
  rangeFilterRows,
  type FieldFilterChip,
  type FieldSelection,
  type FreeTagChip,
  type FreeTagChipSection,
  type RangeFilterRow,
  type RangeSelection,
} from "@/lib/fields";
import { HashIcon } from "@/components/ui/icons";
import { Chip } from "@/components/ui/chip";
import { inputClass, smallButtonClass } from "@/components/ui/ui-classes";
import { fieldsEditLabel } from "@/components/ui/fields-entry";

/**
 * タイムライン上部に置く絞り込み / 集計バー (#60)。仕様は docs/record-mode.md §4.3。
 *
 * - select 項目ごとの行 (項目内 OR / 項目間 AND)、number 項目の範囲の行、その下に自由タグの行 (AND)
 * - thread.tagGroups があれば自由タグをその見出しごとに分け、残りを「その他」にまとめる (#121)
 * - チップの件数は「その項目以外の条件を当てた上での該当数」(ファセット方式)
 * - 選択済みチップをもう一度押すと解除
 * - 未選択で件数 0 のチップは、押せないようにして空振りを防ぐ
 */
export function FieldFilterBar({
  posts,
  defs,
  selection,
  tagKeys,
  ranges,
  onToggleOption,
  onToggleTag,
  onRangeChange,
  onClear,
  matchedCount,
  canEdit = false,
  onEditFields,
  ended = false,
  hasLegacyTagGroups = false,
  tagGroups,
  className = "mb-8",
}: {
  /** 絞り込み前の全投稿。件数集計はこちらを基準にする */
  posts: PostWithMeta[];
  /** thread.fields ?? [] */
  defs: FieldDef[];
  selection: FieldSelection;
  tagKeys: string[];
  ranges: RangeSelection;
  onToggleOption: (fieldId: string, optionId: string) => void;
  onToggleTag: (key: string) => void;
  onRangeChange: (fieldId: string, bound: "min" | "max", raw: string) => void;
  onClear: () => void;
  matchedCount: number;
  /** スレッド所有者なら記録項目の編集への導線を出す (#37) */
  canEdit?: boolean;
  onEditFields?: () => void;
  /** 終了したスレッドか。記録項目の編集への導線を出さない */
  ended?: boolean;
  /** thread.tagGroups がある (変換案内の文言用) */
  hasLegacyTagGroups?: boolean;
  /** thread.tagGroups。自由タグのチップを見出しごとに分ける */
  tagGroups?: TagGroup[];
  /** 外側の余白。記録帳のツールバーでは詰める */
  className?: string;
}) {
  // 自由タグの小見出し・グループ見出しの id (aria-labelledby 用)
  const idPrefix = useId();
  // blur 済みの範囲入力 ("fieldId:min" など)。入力中は不正の注記を出さない
  const [blurred, setBlurred] = useState<ReadonlySet<string>>(new Set());
  const setBlurredKey = (key: string, on: boolean) =>
    setBlurred((prev) => {
      if (prev.has(key) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const groups = useMemo(
    () => fieldFilterGroups(posts, defs, selection, tagKeys, ranges),
    [posts, defs, selection, tagKeys, ranges],
  );
  const tags = useMemo(
    () => freeTagChips(posts, defs, selection, tagKeys, ranges),
    [posts, defs, selection, tagKeys, ranges],
  );
  const tagSections = useMemo(
    () => groupFreeTagChips(tags, tagGroups),
    [tags, tagGroups],
  );
  const rows = useMemo(
    () => rangeFilterRows(posts, defs, selection, tagKeys, ranges),
    [posts, defs, selection, tagKeys, ranges],
  );
  // 終了したスレッドは項目を変えられない (編集画面で項目がロックされる) ので編集への導線を出さない
  const showEdit = canEdit && !ended && onEditFields !== undefined;
  // 絞るものが無くても、所有者には記録項目の編集への入口として見出し行だけ出す (#129)。
  // 投稿 0 件のときは空状態の側が入口を出すので重ねない
  const headerOnly =
    groups.length === 0 && tags.length === 0 && rows.length === 0;
  if (headerOnly && (!showEdit || posts.length === 0)) {
    return null;
  }

  const filtering =
    Object.keys(selection).length > 0 ||
    tagKeys.length > 0 ||
    hasRangeInput(ranges);
  const editLabel = fieldsEditLabel(defs.length, hasLegacyTagGroups);

  const countBadge = (active: boolean, n: number) => (
    <span
      className={`tabular-nums ${active ? "text-white/70" : "text-white/30"}`}
    >
      {n}
    </span>
  );

  const renderOptionChip = (field: FieldDef, c: FieldFilterChip) => {
    const unset = c.optionId === FIELD_UNSET;
    return (
      <Chip
        key={c.optionId}
        onClick={() => onToggleOption(field.id, c.optionId)}
        disabled={c.disabled}
        selected={c.active}
        count={c.count}
        variant={unset ? "dashed" : "default"}
        dim={c.archived}
        title={c.archived ? "入力画面では非表示の選択肢" : undefined}
      >
        {c.label}
      </Chip>
    );
  };

  const renderRangeRow = (r: RangeFilterRow) => {
    const { field } = r;
    const showInvalid = (key: "min" | "max") =>
      r.invalid[key] && blurred.has(`${field.id}:${key}`);
    const range = effectiveRange(r.input, field);
    const reversed =
      range !== null &&
      range.min !== null &&
      range.max !== null &&
      range.min > range.max;
    const bound = (key: "min" | "max") => (
      <input
        type="text"
        inputMode="decimal"
        value={r.input[key]}
        onChange={(e) => {
          setBlurredKey(`${field.id}:${key}`, false);
          onRangeChange(field.id, key, e.target.value);
        }}
        onBlur={() => setBlurredKey(`${field.id}:${key}`, true)}
        placeholder={r.span ? formatRangeBound(r.span[key]) : ""}
        aria-label={`${field.label} の${key === "min" ? "下限" : "上限"}`}
        aria-invalid={showInvalid(key) || undefined}
        className={`w-20 ${inputClass}`}
      />
    );
    return (
      <div key={field.id}>
        <div className="mb-1.5 text-[11px] font-medium text-white/40">
          {field.label}
        </div>
        <div className="flex flex-wrap items-center gap-ctl-gap">
          {bound("min")}
          <span className="text-ctl text-white/40">〜</span>
          {bound("max")}
          {field.unit && (
            <span className="text-ctl text-white/50">
              {field.unit}
            </span>
          )}
          {r.active && (
            <span className="ml-auto flex items-center gap-1.5">
              {countBadge(false, r.count)}
              <button
                type="button"
                onClick={() => {
                  onRangeChange(field.id, "min", "");
                  onRangeChange(field.id, "max", "");
                }}
                aria-label={`${field.label} の範囲を解除`}
                className="inline-flex min-h-ctl-md min-w-ctl-md items-center justify-center rounded-full px-2 text-ctl text-white/40 transition hover:bg-white/10 hover:text-white/80"
              >
                ×
              </button>
            </span>
          )}
        </div>
        {(showInvalid("min") || showInvalid("max")) && (
          <p className="mt-1 text-[11px] text-red-400">
            数字で入力してください
          </p>
        )}
        {reversed && (
          <p className="mt-1 text-[11px] text-red-400">
            下限が上限より大きくなっています
          </p>
        )}
      </div>
    );
  };

  const renderTagChip = (t: FreeTagChip) => (
    <Chip
      key={t.key}
      onClick={() => onToggleTag(t.key)}
      disabled={t.disabled}
      selected={t.active}
      count={t.facetCount}
    >
      #{t.tag}
    </Chip>
  );

  const renderTagSection = (s: FreeTagChipSection<FreeTagChip>, i: number) => {
    const chips = (
      <div className="flex flex-wrap gap-ctl-gap">
        {s.chips.map(renderTagChip)}
      </div>
    );
    // 見出しは重複しうる (同名グループ・「その他」という名のグループ) ので位置で区別する
    const key = `${i}:${s.label ?? ""}`;
    if (s.label === null) return <div key={key}>{chips}</div>;
    const headingId = `${idPrefix}-tag-group-${i}`;
    return (
      <div key={key} role="group" aria-labelledby={headingId}>
        {/* select 項目の見出しと区別するため # 付きで控えめに */}
        <div id={headingId} className="mb-1.5 text-[11px] text-white/30">
          <span aria-hidden="true" className="mr-0.5 text-white/20">
            #
          </span>
          {s.label}
        </div>
        {chips}
      </div>
    );
  };

  return (
    <div className={`${className} rounded-2xl border border-white/5 bg-white/[0.02] p-3.5`}>
      <div className={`flex items-center gap-2 ${headerOnly ? "" : "mb-2.5"}`}>
        <HashIcon className="size-3.5 text-white/30" />
        <span className="text-xs font-medium text-white/50">
          {headerOnly
            ? "記録項目"
            : defs.length > 0
              ? "絞り込む"
              : "タグで絞り込む"}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {filtering && (
            <button
              type="button"
              onClick={onClear}
              className={`${smallButtonClass} bg-fill text-white/50 hover:bg-white/10 hover:text-white/80`}
            >
              クリア
            </button>
          )}
          {showEdit && (
            <button
              type="button"
              onClick={onEditFields}
              className="-my-2 inline-flex min-h-ctl-md items-center rounded-full px-3 text-ctl-sm font-medium text-indigo-300 transition hover:bg-indigo-500/10 hover:text-indigo-200"
            >
              {editLabel}
            </button>
          )}
        </div>
      </div>

      <div className="space-y-2.5">
        {groups.map((g) => (
          <div key={g.field.id}>
            <div className="mb-1.5 text-[11px] font-medium text-white/40">
              {g.field.label}
            </div>
            <div className="flex flex-wrap gap-ctl-gap">
              {g.chips.map((c) => renderOptionChip(g.field, c))}
            </div>
          </div>
        ))}
        {rows.map(renderRangeRow)}
        {tagSections.length > 0 &&
          (groups.length > 0 || rows.length > 0 ? (
            // 項目の行と区別するため、区切り線と小見出しを置く。
            // 自由タグだけのときは上の「タグで絞り込む」で足りるので従来の見た目のまま
            <div
              role="group"
              aria-labelledby={`${idPrefix}-tags`}
              className="space-y-2.5 border-t border-white/5 pt-2.5"
            >
              <div
                id={`${idPrefix}-tags`}
                className="text-[11px] font-medium text-white/40"
              >
                タグ（すべてに一致）
              </div>
              {tagSections.map(renderTagSection)}
            </div>
          ) : (
            tagSections.map(renderTagSection)
          ))}
      </div>

      {filtering && (
        <p className="mt-2.5 text-[11px] text-white/40">
          <span className="font-bold tabular-nums text-indigo-300">
            {matchedCount}
          </span>
          {" / "}
          <span className="tabular-nums">{posts.length}</span> 件を表示中
        </p>
      )}
    </div>
  );
}
