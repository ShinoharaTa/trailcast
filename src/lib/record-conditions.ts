// 絞り込みの条件の一覧と、閉じた行・0 件の提案・シートのチップを組み立てる純関数。
// 仕様は docs/record-mode.md §4.3・§5.3。

import {
  FIELD_UNSET,
  OPTION_PICKER_THRESHOLD,
  setRangeBound,
  toggleFieldOption,
  type FieldFilterChip,
} from "@/lib/fields";
import {
  EMPTY_RECORD_FILTER,
  applyRecordFilter,
  parseQuery,
  type FilterOpts,
  type PostLike,
  type RecordFilter,
} from "@/lib/record";
import {
  availablePeriods,
  periodLabel,
  type PeriodKey,
} from "@/lib/period";
import type { FieldDef } from "@/lib/types";

export type FilterConditionKind =
  | "query"
  | "period"
  | "option"
  | "range"
  | "tag"
  | "unrecorded";

/** 閉じた行のチップ 1 個ぶんの条件 */
export interface FilterCondition {
  /** 一覧の中で一意 (React の key) */
  key: string;
  kind: FilterConditionKind;
  label: string;
  /** 項目・範囲のときの項目名 (label の先頭)。閉じた行で値と見た目を分けるのに使う */
  fieldLabel?: string;
  fieldId?: string;
  optionId?: string;
  tagKey?: string;
  period?: PeriodKey;
}

/**
 * いまの条件を並べる。順は 検索語 → 期間 → 項目 (定義順、選択肢は定義順、未設定は最後)
 * → 範囲 (定義順) → タグ (filter の順) → 未記録。
 * 範囲は「人数 5人〜」「人数 〜5人」「人数 3〜5人」。期間は「期間 2026年」。
 * timeline なら検索語・期間・未記録は出さない (タイムラインでは効かないため)。
 * 定義に無い項目は出さない。定義に無い選択肢 id は id を名前にする
 */
export function filterConditions(
  filter: RecordFilter,
  defs: FieldDef[],
  tagNames: ReadonlyMap<string, string>,
  opts?: FilterOpts,
): FilterCondition[] {
  const out: FilterCondition[] = [];
  if (!opts?.timeline && parseQuery(filter.query).length > 0) {
    out.push({ key: "query", kind: "query", label: `“${filter.query.trim()}”` });
  }
  if (!opts?.timeline && filter.period !== "all") {
    out.push({
      key: "period",
      kind: "period",
      label: `期間 ${periodLabel(filter.period)}`,
      fieldLabel: "期間",
      period: filter.period,
    });
  }

  for (const def of defs) {
    const ids = filter.fields[def.id];
    if (!ids || ids.length === 0) continue;
    const options = def.options ?? [];
    const known = options.filter((o) => ids.includes(o.id));
    const unknown = ids.filter(
      (id) => id !== FIELD_UNSET && !options.some((o) => o.id === id),
    );
    const ordered: { id: string; label: string }[] = [
      ...known.map((o) => ({ id: o.id, label: o.label })),
      ...unknown.map((id) => ({ id, label: id })),
      ...(ids.includes(FIELD_UNSET) ? [{ id: FIELD_UNSET, label: "未設定" }] : []),
    ];
    for (const o of ordered) {
      out.push({
        key: `option:${def.id}:${o.id}`,
        kind: "option",
        label: `${def.label} ${o.label}`,
        fieldLabel: def.label,
        fieldId: def.id,
        optionId: o.id,
      });
    }
  }

  for (const def of defs) {
    const input = filter.ranges[def.id];
    if (!input || (!input.min && !input.max)) continue;
    out.push({
      key: `range:${def.id}`,
      kind: "range",
      label: `${def.label} ${rangeText(input.min, input.max, def.unit ?? "")}`,
      fieldLabel: def.label,
      fieldId: def.id,
    });
  }

  for (const key of filter.tags) {
    out.push({
      key: `tag:${key}`,
      kind: "tag",
      label: `#${tagNames.get(key) ?? key}`,
      tagKey: key,
    });
  }

  if (!opts?.timeline && filter.unrecorded) {
    out.push({ key: "unrecorded", kind: "unrecorded", label: "未記録" });
  }
  return out;
}

/** 範囲の表記。「5人〜」「〜5人」「3〜5人」(入力の文字列をそのまま使う) */
function rangeText(min: string, max: string, unit: string): string {
  if (min && max) return `${min}〜${max}${unit}`;
  return min ? `${min}${unit}〜` : `〜${max}${unit}`;
}

/** その条件だけを外した filter。入力は変更しない */
export function removeCondition(
  filter: RecordFilter,
  c: FilterCondition,
): RecordFilter {
  switch (c.kind) {
    case "query":
      return { ...filter, query: "" };
    case "period":
      return { ...filter, period: "all" };
    case "option":
      if (c.fieldId === undefined || c.optionId === undefined) return filter;
      if (!(filter.fields[c.fieldId] ?? []).includes(c.optionId)) return filter;
      return {
        ...filter,
        fields: toggleFieldOption(filter.fields, c.fieldId, c.optionId),
      };
    case "range": {
      if (c.fieldId === undefined) return filter;
      const ranges = setRangeBound(
        setRangeBound(filter.ranges, c.fieldId, "min", ""),
        c.fieldId,
        "max",
        "",
      );
      return { ...filter, ranges };
    }
    case "tag":
      return { ...filter, tags: filter.tags.filter((k) => k !== c.tagKey) };
    case "unrecorded":
      return { ...filter, unrecorded: false };
  }
}

/**
 * 条件をすべて外す。記録帳は EMPTY_RECORD_FILTER (期間も外れる)。
 * タイムラインは項目・タグ・範囲だけ空にする (期間・検索語・未記録は記録帳の条件なので残す)
 */
export function clearConditions(
  filter: RecordFilter,
  opts?: FilterOpts,
): RecordFilter {
  if (!opts?.timeline) return EMPTY_RECORD_FILTER;
  return { ...filter, fields: {}, tags: [], ranges: {} };
}

/**
 * 0 件のときの提案。条件を 1 つずつ外して件数を数え、0 件のものは捨てて
 * 多い順 (同数は条件の順) に limit 個
 */
export function relaxSuggestions<T extends PostLike>(
  posts: T[],
  defs: FieldDef[],
  filter: RecordFilter,
  tagNames: ReadonlyMap<string, string>,
  opts?: FilterOpts,
  limit = 2,
): { condition: FilterCondition; count: number }[] {
  return filterConditions(filter, defs, tagNames, opts)
    .map((condition) => ({
      condition,
      count: applyRecordFilter(posts, defs, removeCondition(filter, condition), opts)
        .length,
    }))
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export interface PeriodChip {
  key: PeriodKey;
  label: string;
  count: number;
  active: boolean;
}

/**
 * 絞り込みシートの期間のチップ。availablePeriods から all を除いた並び
 * (直近3か月 → 直近1年 → 年の新しい順)。
 * count は期間以外の条件を当てた上での、その期間の件数
 */
export function periodChips<T extends PostLike>(
  posts: T[],
  defs: FieldDef[],
  filter: RecordFilter,
  now: Date,
): PeriodChip[] {
  return availablePeriods(posts, now)
    .filter((p) => p.key !== "all")
    .map((p) => ({
      key: p.key,
      label: p.label,
      count: applyRecordFilter(posts, defs, { ...filter, period: p.key }, { now })
        .length,
      active: filter.period === p.key,
    }));
}

/**
 * 絞り込みシートで項目ごとに並べるチップ。threshold 個以下なら全部 (今の順)。
 * 超えたら全体の件数 (total) の多い順 (安定) に並べ、未設定以外の上位 top 個と、
 * それ以外で選択中のものを出す。残りは「ほか N 件」(hidden) にまとめる
 */
export function foldFilterChips(
  chips: FieldFilterChip[],
  threshold = OPTION_PICKER_THRESHOLD,
  top = 5,
): { shown: FieldFilterChip[]; hidden: number } {
  if (chips.length <= threshold) return { shown: chips, hidden: 0 };
  const sorted = [...chips].sort((a, b) => b.total - a.total);
  const topIds = new Set(
    sorted
      .filter((c) => c.optionId !== FIELD_UNSET)
      .slice(0, top)
      .map((c) => c.optionId),
  );
  const shown = sorted.filter((c) => topIds.has(c.optionId) || c.active);
  return { shown, hidden: chips.length - shown.length };
}

/**
 * 閉じた行に出すチップの数。全部入ればその数。入らなければ「+N」の幅と間隔を
 * 取った残りに丸ごと入る数。最低 1 (1 個目は残りの幅まで縮めて省略表示する)。
 * widths が空なら 0
 */
export function fitChipCount(
  widths: number[],
  available: number,
  gap: number,
  plusWidth: number,
): number {
  if (widths.length === 0) return 0;
  const total =
    widths.reduce((sum, w) => sum + w, 0) + gap * (widths.length - 1);
  if (total <= available) return widths.length;
  const room = available - plusWidth - gap;
  let used = 0;
  let count = 0;
  for (const w of widths) {
    const next = used + (count > 0 ? gap : 0) + w;
    if (next > room) break;
    used = next;
    count++;
  }
  return Math.max(1, count);
}
