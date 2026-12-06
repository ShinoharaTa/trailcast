// 選択肢の多い select 項目を選択シートで選ぶための純関数。
// 登録・編集フォームと絞り込みで同じ並び・検索を使う。

import {
  FIELD_UNSET,
  OPTION_PICKER_THRESHOLD,
  countSelectOptions,
  findOptionByLabel,
  type HasFieldValues,
} from "@/lib/fields";
import { normalizeTag } from "@/lib/tags";
import type { FieldDef, FieldOption } from "@/lib/types";

/** field id → option id → 使われた回数 */
export type OptionUsage = Record<string, Record<string, number>>;

/**
 * select 項目ごとの選択肢の使用回数。複数選択は延べ数。
 * 値の無い投稿 (FIELD_UNSET) は数えない。select 以外の項目は入れない
 */
export function countOptionUsage(
  posts: HasFieldValues[],
  defs: FieldDef[],
): OptionUsage {
  const out: OptionUsage = {};
  for (const def of defs) {
    if (def.type !== "select") continue;
    const counts: Record<string, number> = {};
    for (const { optionId, count } of countSelectOptions(posts, def)) {
      if (optionId === FIELD_UNSET) continue;
      counts[optionId] = count;
    }
    out[def.id] = counts;
  }
  return out;
}

/** 入力に出す選択肢。archived を除くが、選択済みの archived は外せるように残す */
export function inputOptions(
  def: FieldDef,
  selected: string[],
): FieldOption[] {
  return (def.options ?? []).filter(
    (o) => !o.archived || selected.includes(o.id),
  );
}

/** チップを並べずに選択シートで選ぶか (入力に出す選択肢が OPTION_PICKER_THRESHOLD を超える) */
export function usesOptionPicker(def: FieldDef, selected: string[]): boolean {
  return (
    def.type === "select" &&
    inputOptions(def, selected).length > OPTION_PICKER_THRESHOLD
  );
}

/** 使用回数の多い順。同数は元の順 (安定)。usage に無い id は 0 回 */
export function orderByUsage<T extends { id: string }>(
  options: T[],
  usage?: Record<string, number>,
): T[] {
  return options
    .map((option, index) => ({ option, index, count: usage?.[option.id] ?? 0 }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map((x) => x.option);
}

function searchKey(s: string): string {
  return s.normalize("NFKC").trim().toLowerCase();
}

/**
 * 名前の部分一致で絞る (NFKC → trim → 小文字)。語が空なら全件で exact は false。
 * exact は同じ名前の選択肢があるか (追加の判定と同じ findOptionByLabel の比較)
 */
export function searchOptions<T extends { id: string; label: string }>(
  options: T[],
  query: string,
): { hits: T[]; exact: boolean } {
  const q = searchKey(query);
  if (!q) return { hits: options, exact: false };
  const hits = options.filter((o) => searchKey(o.label).includes(q));
  const label = normalizeTag(query);
  const exact =
    label !== null &&
    findOptionByLabel(options, label) !== undefined;
  return { hits, exact };
}

/**
 * 一致部分の強調用に、名前を前・一致・後に分ける。見つからなければ null。
 * 比較は searchOptions と同じ NFKC → 小文字。名前は 1 文字ずつ正規化して、
 * 正規化後の位置から元の名前の位置に戻す (全角の入力でも元の表記のまま切り出す)
 */
export function splitMatch(
  label: string,
  query: string,
): [string, string, string] | null {
  const q = searchKey(query);
  if (!q) return null;
  let normalized = "";
  // normalized の各位置が、元の名前のどの文字 (開始・終了位置) から来たか
  const starts: number[] = [];
  const ends: number[] = [];
  let pos = 0;
  for (const ch of label) {
    const n = ch.normalize("NFKC").toLowerCase();
    normalized += n;
    for (let k = 0; k < n.length; k++) {
      starts.push(pos);
      ends.push(pos + ch.length);
    }
    pos += ch.length;
  }
  const i = normalized.indexOf(q);
  if (i === -1) return null;
  // 1 文字が複数文字に展開される場合は、その文字ごと含める
  const start = starts[i];
  const end = ends[i + q.length - 1];
  return [label.slice(0, start), label.slice(start, end), label.slice(end)];
}

/** 選択行に出す値。選んだ選択肢の名前を「、」でつなぐ。定義に無い id は飛ばす */
export function pickRowText(def: FieldDef, selected: string[]): string {
  const byId = new Map((def.options ?? []).map((o) => [o.id, o.label]));
  return selected
    .map((id) => byId.get(id))
    .filter((label): label is string => label !== undefined)
    .join("、");
}
