"use client";

import {
  useId,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { FieldDef, PostWithMeta, TagGroup } from "@/lib/types";
import {
  FIELD_UNSET,
  effectiveRange,
  fieldFilterGroups,
  formatRangeBound,
  freeTagChips,
  groupFreeTagChips,
  rangeFilterRows,
  setRangeBound,
  toggleFieldOption,
  type FieldFilterChip,
  type FieldFilterGroup,
  type FreeTagChip,
  type FreeTagChipSection,
  type RangeFilterRow,
} from "@/lib/fields";
import { isRecordFilterActive, type RecordFilter } from "@/lib/record";
import { filterByPeriod, type PeriodKey } from "@/lib/period";
import {
  clearConditions,
  foldFilterChips,
  periodChips,
} from "@/lib/record-conditions";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Chip } from "@/components/ui/chip";
import { CloseIcon, SearchIcon } from "@/components/ui/icons";
import {
  OptionPickerSheet,
  type OptionPickerItem,
} from "@/components/ui/option-picker-sheet";
import {
  hintClass,
  iconButtonClass,
  inputClass,
  fieldLabelClass,
  primaryButtonClass,
  searchBoxClass,
  secondaryButtonClass,
} from "@/components/ui/ui-classes";

export interface FilterSheetProps {
  open: boolean;
  onClose: () => void;
  /** 「N 件を表示」で閉じたとき。渡さなければ onClose */
  onShowResults?: () => void;
  /** timeline は検索語と「整理」を出さない */
  mode: "timeline" | "log";
  /**
   * 絞り込み前の全投稿。チップの件数はこちらを基準に数える
   * (log では期間を当てた投稿を基準にする)
   */
  posts: PostWithMeta[];
  defs: FieldDef[];
  filter: RecordFilter;
  /** 期間の基準時刻 (親で 1 度だけ作ったもの) */
  now: Date;
  /** 範囲の解除は下限・上限を続けて更新するので、関数での更新も受ける */
  onFilterChange: Dispatch<SetStateAction<RecordFilter>>;
  /** いまの条件での件数 (「N 件を表示」) */
  matchedCount: number;
  /** thread.tagGroups。自由タグのチップを見出しごとに分ける */
  tagGroups?: TagGroup[];
  unrecordedCount: number;
  /** 記録項目の編集への導線の文言 (fieldsEditLabel) */
  editLabel?: string;
  /** 渡したときだけ末尾に記録項目の編集への導線を出す */
  onEditFields?: () => void;
}

/**
 * 絞り込みシート (記録帳・タイムライン)。仕様は docs/record-mode.md §4.3。
 *
 * - 条件は選ぶたびにその場で反映する。「N 件を表示」は閉じるだけ
 * - 期間は log だけ。1 つだけ選べ、選択中を押すと外れる
 * - select 項目は項目内 OR / 項目間 AND、number 項目は範囲、自由タグは AND
 * - チップの件数は「その項目以外の条件を当てた上での該当数」(ファセット方式)
 * - 選択肢が OPTION_PICKER_THRESHOLD を超える項目は上位 5 個＋選択中だけ並べ、
 *   残りは「ほか N 件」から選択シートで選ぶ
 * - 履歴は親の modal が持つので、このシートは historyKind を渡さない
 */
export function FilterSheet(props: FilterSheetProps) {
  const { open, onClose, onShowResults, mode, filter, onFilterChange, matchedCount } =
    props;
  const timeline = mode === "timeline";
  const active = isRecordFilterActive(filter, { timeline });
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="絞り込み"
      tall
      footer={
        <div className="flex gap-ctl-gap">
          <button
            type="button"
            onClick={() => onFilterChange((prev) => clearConditions(prev, { timeline }))}
            disabled={!active}
            className={secondaryButtonClass}
          >
            すべて解除
          </button>
          <button
            type="button"
            onClick={onShowResults ?? onClose}
            className={`flex-1 ${primaryButtonClass}`}
          >
            {matchedCount} 件を表示
          </button>
        </div>
      }
    >
      {/* 閉じると中身が外れるので、「ほか N 件」と範囲入力の状態は開くたびに戻る */}
      <FilterSheetBody {...props} />
    </BottomSheet>
  );
}

const groupClass = "border-t border-line-subtle py-4 first:border-t-0 first:pt-1";

function FilterSheetBody({
  mode,
  posts: allPosts,
  defs,
  filter,
  now,
  onFilterChange,
  matchedCount,
  tagGroups,
  unrecordedCount,
  editLabel,
  onEditFields,
}: FilterSheetProps) {
  const idPrefix = useId();
  // 「ほか N 件」で選択シートを開いている項目 id
  const [pickerFieldId, setPickerFieldId] = useState<string | null>(null);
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

  const { fields: selection, tags: tagKeys, ranges, period } = filter;
  // 記録では項目・タグ・範囲のチップの件数を、期間を当てた投稿で数える
  const posts = useMemo(
    () => (mode === "log" ? filterByPeriod(allPosts, period, now) : allPosts),
    [mode, allPosts, period, now],
  );
  const periods = useMemo(
    () =>
      mode === "log" && allPosts.length > 0
        ? periodChips(allPosts, defs, filter, now)
        : [],
    [mode, allPosts, defs, filter, now],
  );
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

  const toggleOption = (fieldId: string, optionId: string) =>
    onFilterChange((prev) => ({
      ...prev,
      fields: toggleFieldOption(prev.fields, fieldId, optionId),
    }));
  const clearField = (fieldId: string) =>
    onFilterChange((prev) => {
      const fields = { ...prev.fields };
      delete fields[fieldId];
      return { ...prev, fields };
    });
  const toggleTag = (key: string) =>
    onFilterChange((prev) => ({
      ...prev,
      tags: prev.tags.includes(key)
        ? prev.tags.filter((k) => k !== key)
        : [...prev.tags, key],
    }));
  const togglePeriod = (key: PeriodKey) =>
    onFilterChange((prev) => ({
      ...prev,
      period: prev.period === key ? "all" : key,
    }));
  const setRange = (fieldId: string, bound: "min" | "max", raw: string) =>
    onFilterChange((prev) => ({
      ...prev,
      ranges: setRangeBound(prev.ranges, fieldId, bound, raw),
    }));

  const pickerGroup = groups.find((g) => g.field.id === pickerFieldId);
  // 選択シートの候補は全体の件数の多い順、未設定は最後
  const pickerItems: OptionPickerItem[] = pickerGroup
    ? [
        ...pickerGroup.chips
          .filter((c) => c.optionId !== FIELD_UNSET)
          .sort((a, b) => b.total - a.total),
        ...pickerGroup.chips.filter((c) => c.optionId === FIELD_UNSET),
      ].map((c) => ({
        id: c.optionId,
        label: c.label,
        count: c.count,
        archived: c.archived,
        disabled: c.disabled,
      }))
    : [];

  const renderOptionChip = (field: FieldDef, c: FieldFilterChip) => (
    <Chip
      key={c.optionId}
      onClick={() => toggleOption(field.id, c.optionId)}
      disabled={c.disabled}
      selected={c.active}
      count={c.count}
      variant={c.optionId === FIELD_UNSET ? "dashed" : "default"}
      dim={c.archived}
      title={c.archived ? "入力画面では非表示の選択肢" : undefined}
    >
      {c.label}
    </Chip>
  );

  const renderGroup = (g: FieldFilterGroup) => {
    const { shown, hidden } = foldFilterChips(g.chips);
    const selectedCount = selection[g.field.id]?.length ?? 0;
    const headingId = `${idPrefix}-field-${g.field.id}`;
    return (
      <section key={g.field.id} aria-labelledby={headingId} className={groupClass}>
        <div className="mb-2 flex items-center gap-2">
          <h3 id={headingId} className={`min-w-0 truncate ${fieldLabelClass}`}>
            {g.field.label}
          </h3>
          {selectedCount > 0 && (
            <>
              <span className="shrink-0 text-ctl-sm font-bold text-indigo-300">
                {selectedCount} 件選択
              </span>
              <button
                type="button"
                onClick={() => clearField(g.field.id)}
                aria-label={`${g.field.label}の選択を外す`}
                className="-my-2 ml-auto inline-flex min-h-ctl-md shrink-0 items-center px-2 text-ctl-sm text-white/50 transition hover:text-white/80"
              >
                外す
              </button>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-ctl-gap">
          {shown.map((c) => renderOptionChip(g.field, c))}
          {hidden > 0 && (
            <Chip
              variant="dashed"
              onClick={() => setPickerFieldId(g.field.id)}
              aria-haspopup="dialog"
            >
              ほか {hidden} 件
            </Chip>
          )}
        </div>
      </section>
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
    const headingId = `${idPrefix}-range-${field.id}`;
    const bound = (key: "min" | "max") => (
      <input
        type="text"
        inputMode="decimal"
        value={r.input[key]}
        onChange={(e) => {
          setBlurredKey(`${field.id}:${key}`, false);
          setRange(field.id, key, e.target.value);
        }}
        onBlur={() => setBlurredKey(`${field.id}:${key}`, true)}
        placeholder={r.span ? formatRangeBound(r.span[key]) : ""}
        aria-label={`${field.label} の${key === "min" ? "下限" : "上限"}`}
        aria-invalid={showInvalid(key) || undefined}
        className={`w-full min-w-0 flex-1 ${inputClass}`}
      />
    );
    return (
      <section key={field.id} aria-labelledby={headingId} className={groupClass}>
        <h3 id={headingId} className={`mb-ctl-gap truncate ${fieldLabelClass}`}>
          {field.label}
        </h3>
        <div className="flex items-center gap-ctl-gap">
          {bound("min")}
          <span className="shrink-0 text-ctl text-white/40">〜</span>
          {bound("max")}
          {field.unit && (
            <span className="shrink-0 text-ctl text-white/50">{field.unit}</span>
          )}
          {r.active && (
            <span className="flex shrink-0 items-center">
              <span className="text-ctl-sm tabular-nums text-white/30">{r.count} 件</span>
              <button
                type="button"
                onClick={() => {
                  setRange(field.id, "min", "");
                  setRange(field.id, "max", "");
                }}
                aria-label={`${field.label} の範囲を解除`}
                className={`${iconButtonClass} -mr-2 text-white/40 hover:bg-white/10 hover:text-white/80`}
              >
                <CloseIcon className="size-icon-sm" />
              </button>
            </span>
          )}
        </div>
        {(showInvalid("min") || showInvalid("max")) && (
          <p className={`mt-1 ${hintClass} text-red-400`}>数字で入力してください</p>
        )}
        {reversed && (
          <p className={`mt-1 ${hintClass} text-red-400`}>
            下限が上限より大きくなっています
          </p>
        )}
      </section>
    );
  };

  const renderTagChip = (t: FreeTagChip) => (
    <Chip
      key={t.key}
      onClick={() => toggleTag(t.key)}
      disabled={t.disabled}
      selected={t.active}
      count={t.facetCount}
    >
      #{t.tag}
    </Chip>
  );

  const renderTagSection = (s: FreeTagChipSection<FreeTagChip>, i: number) => {
    const chips = (
      <div className="flex flex-wrap gap-ctl-gap">{s.chips.map(renderTagChip)}</div>
    );
    // 見出しは重複しうる (同名グループ・「その他」という名のグループ) ので位置で区別する
    const key = `${i}:${s.label ?? ""}`;
    if (s.label === null) return <div key={key}>{chips}</div>;
    const headingId = `${idPrefix}-tag-group-${i}`;
    return (
      <div key={key} role="group" aria-labelledby={headingId}>
        <div id={headingId} className="mb-1.5 text-ctl-sm text-white/40">
          <span aria-hidden="true" className="mr-0.5 text-white/20">
            #
          </span>
          {s.label}
        </div>
        {chips}
      </div>
    );
  };

  // 選択中なら件数 0 になっても解除できるように出す
  const showUnrecorded =
    mode === "log" && defs.length > 0 && (unrecordedCount > 0 || filter.unrecorded);

  return (
    <>
      {mode === "log" && (
        <div className="pb-4">
          <label className={searchBoxClass}>
            <SearchIcon aria-hidden className="size-icon-sm shrink-0 text-white/40" />
            <input
              type="search"
              inputMode="search"
              value={filter.query}
              onChange={(e) => {
                const query = e.target.value;
                onFilterChange((prev) => ({ ...prev, query }));
              }}
              placeholder="本文・タグ・項目で探す"
              aria-label="記録を検索"
              className="min-w-0 flex-1 bg-transparent text-input text-white outline-none placeholder:text-white/30"
            />
          </label>
        </div>
      )}

      <div>
        {periods.length > 0 && (
          <section aria-labelledby={`${idPrefix}-period`} className={groupClass}>
            <h3 id={`${idPrefix}-period`} className={`mb-ctl-gap ${fieldLabelClass}`}>
              期間
            </h3>
            <div className="flex flex-wrap gap-ctl-gap">
              {periods.map((p) => (
                <Chip
                  key={p.key}
                  onClick={() => togglePeriod(p.key)}
                  disabled={!p.active && p.count === 0}
                  selected={p.active}
                  count={p.count}
                >
                  {p.label}
                </Chip>
              ))}
            </div>
          </section>
        )}
        {groups.map(renderGroup)}
        {rows.map(renderRangeRow)}
        {tagSections.length > 0 && (
          <section aria-labelledby={`${idPrefix}-tags`} className={groupClass}>
            <h3 id={`${idPrefix}-tags`} className={`mb-ctl-gap ${fieldLabelClass}`}>
              タグ（すべてに一致）
            </h3>
            <div className="space-y-3">{tagSections.map(renderTagSection)}</div>
          </section>
        )}
        {showUnrecorded && (
          <section aria-labelledby={`${idPrefix}-tidy`} className={groupClass}>
            <h3 id={`${idPrefix}-tidy`} className={`mb-ctl-gap ${fieldLabelClass}`}>
              整理
            </h3>
            <Chip
              variant="amber"
              selected={filter.unrecorded}
              count={unrecordedCount}
              onClick={() =>
                onFilterChange((prev) => ({ ...prev, unrecorded: !prev.unrecorded }))
              }
            >
              未記録
            </Chip>
          </section>
        )}
        {onEditFields && (
          <div className={groupClass}>
            <button
              type="button"
              onClick={onEditFields}
              className="-mx-2 inline-flex min-h-ctl-md items-center px-2 text-ctl-sm font-medium text-indigo-300 transition hover:text-indigo-200"
            >
              {editLabel}
            </button>
          </div>
        )}
      </div>

      {pickerGroup && (
        <OptionPickerSheet
          open
          onClose={() => setPickerFieldId(null)}
          fieldLabel={pickerGroup.field.label}
          items={pickerItems}
          selected={selection[pickerGroup.field.id] ?? []}
          multiple
          onToggle={(id) => toggleOption(pickerGroup.field.id, id)}
          countUnit="件"
          sectionLabel="件数の多い順"
          doneLabel={`${matchedCount} 件を表示`}
        />
      )}
    </>
  );
}
