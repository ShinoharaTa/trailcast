"use client";

import type { FieldDef, PostWithMeta } from "@/lib/types";
import { resolveFieldValues, type FieldSelection } from "@/lib/fields";
import { formatResolvedValue } from "@/lib/fields-format";
import { tagKey } from "@/lib/tags";

// タイムラインの投稿カードと一覧の行で共通に使う、記録項目の値とタグの表示。

/**
 * チェックポイント本文の下、タグの前に出す記録項目の値 (「項目名 値」)。
 * select の値はボタンで、押すとその選択肢の絞り込みをトグルする (#60)
 *
 * compact (一覧の行) では項目名を見せず、値だけを項目の定義順に並べる (#137)。
 * 項目名は読み上げに残す。単位の無い数値は値だけでは何の数か分からないので、項目名も見せる
 */
export function PostFieldValues({
  post,
  defs,
  selection,
  onToggleOption,
  compact = false,
  className = "mt-3",
}: {
  post: PostWithMeta;
  defs: FieldDef[];
  selection: FieldSelection;
  onToggleOption: (fieldId: string, optionId: string) => void;
  /** 一覧の行用。項目名を見せずに値だけを出す。並べる枠 (flex・行間 gap-1.5) は親が持つ */
  compact?: boolean;
  /** 外側の余白 (compact では使わない) */
  className?: string;
}) {
  const items = resolveFieldValues(post, defs)
    .map((r) => ({ resolved: r, text: formatResolvedValue(r) }))
    .filter((item) => item.text);
  if (items.length === 0) return null;
  return (
    <div
      className={compact ? "contents" : `${className} flex flex-wrap gap-1.5`}
    >
      {items.map(({ resolved, text }) => {
        const { field } = resolved;
        if (field.type !== "select") {
          const hideLabel =
            compact && !(field.type === "number" && !field.unit);
          // compact で項目名も見せるときは、長い項目名の側を省略して値を必ず見せる
          const keepValue = compact && !hideLabel;
          return (
            <span
              key={field.id}
              className="flex h-ctl-xs max-w-full items-center gap-1 rounded-full bg-fill px-ctl-px-sm text-meta"
            >
              <span
                className={
                  hideLabel
                    ? "sr-only"
                    : `text-white/40 ${keepValue ? "min-w-0 truncate" : "shrink-0"}`
                }
              >
                {field.label}
              </span>
              <span
                className={`truncate text-white/75 ${keepValue ? "max-w-full shrink-0" : "min-w-0"}`}
              >
                {text}
              </span>
            </span>
          );
        }
        const byId = new Map((field.options ?? []).map((o) => [o.id, o]));
        const selected = selection[field.id] ?? [];
        // compact は値ごとに 1 つのチップにして、複数選択が潰れずに折り返すようにする
        const optionSize = compact
          ? "h-ctl-xs max-w-full px-ctl-px-sm"
          : "self-stretch px-1.5";
        return (
          <span
            key={field.id}
            className={`text-meta ${
              compact
                ? "contents"
                : "flex h-ctl-xs max-w-full items-center gap-0.5 rounded-full bg-fill pl-ctl-px-sm pr-1"
            }`}
          >
            {!compact && (
              <span className="mr-0.5 shrink-0 text-white/40">{field.label}</span>
            )}
            {[...new Set(resolved.optionIds ?? [])].map((id) => {
              const opt = byId.get(id);
              // 定義から消えた選択肢は絞り込めないので文字だけ出す
              if (!opt) {
                const unknown = formatResolvedValue({ ...resolved, optionIds: [id] });
                return compact ? (
                  <span
                    key={id}
                    className={`flex items-center rounded-full bg-fill text-white/40 ${optionSize}`}
                  >
                    <span className="sr-only">{field.label}</span>
                    <span className="truncate">{unknown}</span>
                  </span>
                ) : (
                  <span key={id} className="min-w-0 truncate px-1.5 text-white/40">
                    {unknown}
                  </span>
                );
              }
              const active = selected.includes(id);
              return (
                // 当たり判定はチップの高さ＋行間 (gap-1.5) まで。上下の行の値と重ならない
                <button
                  key={id}
                  type="button"
                  onClick={() => onToggleOption(field.id, id)}
                  aria-label={compact ? `${field.label} ${opt.label}` : undefined}
                  aria-pressed={active}
                  className={`tap-target flex min-w-0 items-center rounded-full ${optionSize} transition [--tap-target-h:calc(100%+--spacing(1.5))] ${
                    active
                      ? "bg-indigo-500/30 text-indigo-100"
                      : `text-white/75 hover:bg-white/10 hover:text-white ${compact ? "bg-fill" : ""}`
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </span>
        );
      })}
    </div>
  );
}

/** チェックポイント本文の下に出すタグ。クリックでその絞り込みをトグルする */
export function PostTags({
  tags,
  selectedKeys,
  onToggle,
  compact = false,
  className = "mt-3",
}: {
  tags: string[];
  selectedKeys: string[];
  onToggle: (key: string) => void;
  /** 一覧の行用。チップを値チップと同じ 24px にする。並べる枠 (flex・行間 gap-1.5) は親が持つ */
  compact?: boolean;
  /** 外側の余白 (compact では使わない) */
  className?: string;
}) {
  if (tags.length === 0) return null;
  return (
    <div
      className={
        compact ? "contents" : `${className} flex flex-wrap gap-ctl-gap`
      }
    >
      {tags.map((tag) => {
        const key = tagKey(tag);
        const active = selectedKeys.includes(key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onToggle(key)}
            aria-pressed={active}
            className={`tap-target inline-flex max-w-full items-center rounded-full px-ctl-px-sm font-medium transition ${
              // compact の当たり判定は値チップと同じく、チップの高さ＋行間まで
              compact
                ? "h-ctl-xs text-meta [--tap-target-h:calc(100%+--spacing(1.5))]"
                : "h-ctl-sm text-ctl-sm"
            } ${
              active
                ? "bg-indigo-500/30 text-indigo-100"
                : "bg-indigo-500/10 text-indigo-300/80 hover:bg-indigo-500/20 hover:text-indigo-200"
            }`}
          >
            {compact ? <span className="truncate">#{tag}</span> : `#${tag}`}
          </button>
        );
      })}
    </div>
  );
}
