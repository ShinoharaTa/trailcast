"use client";

import { useState } from "react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import {
  CheckIcon,
  CloseIcon,
  PlusIcon,
  SearchIcon,
} from "@/components/ui/icons";
import {
  hintClass,
  iconButtonClass,
  primaryButtonClass,
  subLabelClass,
  searchBoxClass,
} from "@/components/ui/ui-classes";
import { MAX_FIELD_OPTIONS } from "@/lib/fields";
import { searchOptions, splitMatch } from "@/lib/option-picker";
import { MAX_TAG_LENGTH, normalizeTag } from "@/lib/tags";

export interface OptionPickerItem {
  id: string;
  label: string;
  /** 右に出す回数・件数 */
  count: number;
  /** 非表示の選択肢 (名前の後に「(非表示)」) */
  archived?: boolean;
  disabled?: boolean;
}

export interface OptionPickerSheetProps {
  open: boolean;
  onClose: () => void;
  /** 題は「{fieldLabel}を選ぶ」 */
  fieldLabel: string;
  /** 並び済みの候補 */
  items: OptionPickerItem[];
  selected: string[];
  /** false なら 1 回押すと選んで閉じる。true なら開いたまま */
  multiple: boolean;
  onToggle: (id: string) => void;
  countUnit: "回" | "件";
  /** 検索語が空のときの見出し */
  sectionLabel: string;
  /** 渡したときだけ、一致する名前が無い検索語を追加できる。label は normalizeTag 済み */
  onAdd?: (label: string) => void;
  /** 選択肢が上限に達して追加できない */
  addDisabled?: boolean;
  /** multiple のとき footer に出す主ボタン。押すと閉じるだけ */
  doneLabel?: string;
}

/**
 * 選択肢の多い項目を、検索つきの一覧から選ぶシート。
 * 登録・編集フォームと絞り込みの「ほか N 件」で使う
 */
export function OptionPickerSheet(props: OptionPickerSheetProps) {
  const { open, onClose, fieldLabel, items, multiple, doneLabel } = props;
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={`${fieldLabel}を選ぶ`}
      subtitle={`${items.length} 件`}
      tall
      historyKind="option-picker"
      footer={
        multiple && doneLabel ? (
          <button
            type="button"
            onClick={onClose}
            className={`w-full ${primaryButtonClass}`}
          >
            {doneLabel}
          </button>
        ) : undefined
      }
    >
      {/* 閉じると中身が外れるので、検索語は開くたびに空に戻る */}
      <OptionPickerBody {...props} />
    </BottomSheet>
  );
}

function OptionPickerBody({
  onClose,
  fieldLabel,
  items,
  selected,
  multiple,
  onToggle,
  countUnit,
  sectionLabel,
  onAdd,
  addDisabled,
}: OptionPickerSheetProps) {
  const [query, setQuery] = useState("");
  const { hits, exact } = searchOptions(items, query);
  const searching = query.trim() !== "";
  const addLabel = normalizeTag(query);
  // 追加の行 (または上限の注記) を出すか
  const offerAdd = Boolean(onAdd) && searching && !exact && addLabel !== null;
  const maxCount = Math.max(0, ...items.map((i) => i.count));

  const pick = (id: string) => {
    onToggle(id);
    if (!multiple) onClose();
  };

  const add = () => {
    if (!onAdd || addLabel === null || addDisabled) return;
    onAdd(addLabel);
    if (multiple) setQuery("");
    else onClose();
  };

  // 長い名前は名前の部分だけ省略し、「」を{項目名}に追加」は必ず見せる
  const addText = (
    <>
      <span className="shrink-0">「</span>
      <span className="min-w-0 truncate">{addLabel ?? ""}</span>
      <span className="shrink-0">」を{fieldLabel}に追加</span>
    </>
  );
  const limitNote = (
    <p className={`${hintClass} py-3 text-white/40`}>
      選択肢が上限（{MAX_FIELD_OPTIONS} 件）です
    </p>
  );

  return (
    <>
      <div className="sticky top-0 z-10 bg-surface-900 pb-1">
        <label className={searchBoxClass}>
          <SearchIcon aria-hidden className="size-icon-sm shrink-0 text-white/40" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={MAX_TAG_LENGTH}
            placeholder={
              onAdd
                ? `${fieldLabel}を検索、または新しく入力`
                : `${fieldLabel}を検索`
            }
            aria-label={`${fieldLabel}を検索`}
            className="min-w-0 flex-1 bg-transparent text-input text-white placeholder-white/30 outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="検索語を消す"
              className={`${iconButtonClass} -mr-3 text-white/40 hover:bg-white/10 hover:text-white`}
            >
              <CloseIcon className="size-icon-sm" />
            </button>
          )}
        </label>
      </div>

      {searching && hits.length === 0 ? (
        <div className="py-8 text-center">
          <p className="break-words text-ctl text-white/50">
            「{query.trim()}」に一致する{fieldLabel}はありません
          </p>
          {offerAdd &&
            (addDisabled ? (
              limitNote
            ) : (
              <button
                type="button"
                onClick={add}
                className={`mt-4 w-full ${primaryButtonClass}`}
              >
                <PlusIcon aria-hidden className="size-icon-sm shrink-0" />
                <span className="flex min-w-0">{addText}</span>
              </button>
            ))}
        </div>
      ) : (
        <>
          <p className={`pb-1 pt-3 ${subLabelClass}`}>
            {searching ? `${hits.length} 件` : sectionLabel}
          </p>
          <ul>
            {hits.map((item) => {
              const on = selected.includes(item.id);
              const parts = searching ? splitMatch(item.label, query.trim()) : null;
              return (
                <li key={item.id} className="border-b border-line-subtle">
                  <button
                    type="button"
                    onClick={() => pick(item.id)}
                    disabled={item.disabled}
                    aria-pressed={on}
                    className="flex min-h-ctl-lg w-full items-center gap-3 text-left transition hover:bg-fill disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <span
                      aria-hidden
                      className={`flex size-icon-md shrink-0 items-center justify-center border-2 ${
                        multiple ? "rounded" : "rounded-full"
                      } ${
                        on
                          ? "border-indigo-400 bg-indigo-500 text-white"
                          : "border-white/30"
                      }`}
                    >
                      {on && <CheckIcon className="size-icon-sm" />}
                    </span>
                    <span
                      className={`min-w-0 flex-1 truncate text-ctl ${
                        on ? "font-semibold text-indigo-100" : "text-white/90"
                      }`}
                    >
                      {parts ? (
                        <>
                          {parts[0]}
                          <span className="font-bold text-indigo-300">
                            {parts[1]}
                          </span>
                          {parts[2]}
                        </>
                      ) : (
                        item.label
                      )}
                      {item.archived && (
                        <span className="ml-1 text-white/40">(非表示)</span>
                      )}
                    </span>
                    <span className="shrink-0 text-ctl-sm tabular-nums text-white/40">
                      {item.count} {countUnit}
                    </span>
                    <span
                      aria-hidden
                      className="h-1 w-9 shrink-0 overflow-hidden rounded-full bg-white/10"
                    >
                      <span
                        className="block h-full rounded-full bg-indigo-400/70"
                        style={{
                          width: `${maxCount > 0 ? (item.count / maxCount) * 100 : 0}%`,
                        }}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {/* 部分一致があっても、同じ名前が無ければ一番下で追加できる */}
          {offerAdd &&
            (addDisabled ? (
              limitNote
            ) : (
              <button
                type="button"
                onClick={add}
                className="flex min-h-ctl-lg w-full items-center gap-3 text-left transition hover:bg-fill"
              >
                <span
                  aria-hidden
                  className="flex size-icon-md shrink-0 items-center justify-center rounded-full border border-dashed border-indigo-300/60 text-indigo-300"
                >
                  <PlusIcon className="size-icon-sm" />
                </span>
                <span className="flex min-w-0 flex-1 text-ctl font-bold text-indigo-300">
                  {addText}
                </span>
              </button>
            ))}
        </>
      )}
    </>
  );
}
