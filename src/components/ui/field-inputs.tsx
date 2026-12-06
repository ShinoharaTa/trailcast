"use client";

import { useEffect, useState } from "react";
import {
  DECIMAL_PATTERN,
  normalizeDecimalInput,
  MAX_FIELD_OPTIONS,
  MAX_NUMBER_VALUE_LENGTH,
  MAX_TEXT_VALUE_LENGTH,
  isBlankOptionLabel,
  toggleSelectOption,
} from "@/lib/fields";
import { MAX_TAG_LENGTH, normalizeTag } from "@/lib/tags";
import { formatDuration, parseDurationInput } from "@/lib/fields-format";
import {
  inputOptions,
  orderByUsage,
  pickRowText,
  usesOptionPicker,
  type OptionUsage,
} from "@/lib/option-picker";
import type { FieldDef, FieldValue } from "@/lib/types";
import { Chip } from "@/components/ui/chip";
import { ChevronRightIcon, CloseIcon } from "@/components/ui/icons";
import { OptionPickerSheet } from "@/components/ui/option-picker-sheet";
import {
  fieldLabelClass,
  hintClass,
  iconButtonClass,
  inputClass,
  searchBoxClass,
} from "@/components/ui/ui-classes";

export interface FieldInputsProps {
  /** 入力させる項目 (archived は渡す前に除外する) */
  defs: FieldDef[];
  values: FieldValue[];
  onChange: (values: FieldValue[]) => void;
  disabled?: boolean;
  /**
   * 不正な入力 (decimal に合わない・長すぎる数値、解析できない時間) や
   * 「＋ 追加」に追加していない入力が残っているかが変わったときに呼ぶ。
   * 呼び出し側は false の間、送信ボタンを無効にする
   */
  onValidityChange?: (valid: boolean) => void;
  /**
   * 渡したときだけ select の末尾に「＋ 追加」を出す (投稿・編集画面の所有者用)。
   * label は normalizeTag 済み。重複の判定と選択は呼び出し側で行う
   */
  onAddOption?: (fieldId: string, label: string) => void;
  /** このスレッドでの選択肢の使用回数。選択シートの並びと回数に使う */
  usage?: OptionUsage;
}

/** 定義の並びを、続けて並べる塊に分ける (数値・時間は 2 列、選択行は詰めて並べる) */
type FieldSegment =
  | { kind: "pair"; defs: FieldDef[] }
  | { kind: "picker"; defs: FieldDef[] }
  | { kind: "single"; def: FieldDef };

/**
 * スレッドの記録項目の入力欄。定義順に縦に並べる。
 * 選択肢の多い select は 1 行の選択行にして、押すと選択シートで選ぶ。
 * 不正な数値・時間は values に入れたまま / 外したままにして、保存時の
 * sanitizePostFieldsForRecord に落とさせる。
 */
export function FieldInputs({
  defs,
  values,
  onChange,
  disabled,
  onValidityChange,
  onAddOption,
  usage,
}: FieldInputsProps) {
  // 選択シートを開いている項目 id
  const [pickerFieldId, setPickerFieldId] = useState<string | null>(null);
  // 「＋ 追加」で入力中の項目 id と、その入力値
  const [addingFieldId, setAddingFieldId] = useState<string | null>(null);
  const [optionDraft, setOptionDraft] = useState("");
  // 時間は入力された文字列のまま持つ (正規化して書き換えない)。初期値は values から作る
  const [durations, setDurations] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const v of values) {
      if (v.$type === "net.shino3.trailcast.post#durationValue") {
        out[v.field] = formatDuration(v.seconds);
      }
    }
    return out;
  });

  const fieldsValid = defs.every((def) => {
    if (def.type === "number") {
      const v = values.find((x) => x.field === def.id);
      if (v?.$type !== "net.shino3.trailcast.post#numberValue") return true;
      const value = normalizeDecimalInput(v.value);
      return (
        value === "" ||
        (DECIMAL_PATTERN.test(value) &&
          value.length <= MAX_NUMBER_VALUE_LENGTH)
      );
    }
    if (def.type === "duration") {
      return parseDurationInput(durations[def.id] ?? "") !== "invalid";
    }
    return true;
  });
  // 「＋ 追加」の入力欄に文字が残っている間は送信させない (追加し忘れを防ぐ)
  // (入力欄が出ていないとき = 項目が消えた・上限に達したときは数えない)
  const draftPending =
    Boolean(onAddOption) &&
    !isBlankOptionLabel(optionDraft) &&
    defs.some(
      (d) =>
        d.id === addingFieldId &&
        (d.options?.length ?? 0) < MAX_FIELD_OPTIONS,
    );
  const valid = fieldsValid && !draftPending;
  useEffect(() => {
    onValidityChange?.(valid);
  }, [valid, onValidityChange]);

  if (defs.length === 0) return null;

  const valueOf = (fieldId: string) => values.find((v) => v.field === fieldId);
  const selectedOf = (fieldId: string): string[] => {
    const current = valueOf(fieldId);
    return current?.$type === "net.shino3.trailcast.post#selectValue"
      ? current.options
      : [];
  };

  /** その項目の値を差し替える。null なら外す。位置は保つ */
  const setValue = (fieldId: string, next: FieldValue | null) => {
    const idx = values.findIndex((v) => v.field === fieldId);
    if (idx === -1) {
      if (next) onChange([...values, next]);
      return;
    }
    onChange(
      next
        ? values.map((v, i) => (i === idx ? next : v))
        : values.filter((_, i) => i !== idx),
    );
  };

  const toggleOption = (def: FieldDef, optionId: string) => {
    const current = valueOf(def.id);
    // 定義に無い id は操作で残さない (archived の選択肢は定義にあるので残す)
    const known = new Set((def.options ?? []).map((o) => o.id));
    const selected =
      current?.$type === "net.shino3.trailcast.post#selectValue"
        ? current.options.filter((id) => known.has(id))
        : [];
    const options = toggleSelectOption(
      selected,
      optionId,
      Boolean(def.multiple),
    );
    setValue(
      def.id,
      options.length > 0
        ? {
            $type: "net.shino3.trailcast.post#selectValue",
            field: def.id,
            options,
          }
        : null,
    );
  };

  const cancelAddOption = () => {
    setAddingFieldId(null);
    setOptionDraft("");
  };

  const submitAddOption = (fieldId: string) => {
    const label = normalizeTag(optionDraft);
    if (!label || !onAddOption) return;
    onAddOption(fieldId, label);
    cancelAddOption();
  };

  const changeDuration = (fieldId: string, raw: string) => {
    setDurations((prev) => ({ ...prev, [fieldId]: raw }));
    const seconds = parseDurationInput(raw);
    setValue(
      fieldId,
      typeof seconds === "number"
        ? {
            $type: "net.shino3.trailcast.post#durationValue",
            field: fieldId,
            seconds,
          }
        : null,
    );
  };

  const segments: FieldSegment[] = [];
  for (const def of defs) {
    const last = segments[segments.length - 1];
    if (def.type === "number" || def.type === "duration") {
      if (last?.kind === "pair") last.defs.push(def);
      else segments.push({ kind: "pair", defs: [def] });
    } else if (usesOptionPicker(def, selectedOf(def.id))) {
      if (last?.kind === "picker") last.defs.push(def);
      else segments.push({ kind: "picker", defs: [def] });
    } else {
      segments.push({ kind: "single", def });
    }
  }

  /** 選択肢の多い select の 1 行。押すと選択シート、× で選択を外す */
  const renderPickerRow = (def: FieldDef) => {
    const selected = selectedOf(def.id);
    const text = pickRowText(def, selected);
    return (
      <div
        key={def.id}
        className="flex h-ctl-lg items-center rounded-ctl border border-line bg-fill"
      >
        <button
          type="button"
          onClick={() => setPickerFieldId(def.id)}
          disabled={disabled}
          aria-haspopup="dialog"
          className={`flex h-full min-w-0 flex-1 items-center gap-3 rounded-ctl pl-ctl-px text-left disabled:opacity-50 ${
            text ? "" : "pr-ctl-px"
          }`}
        >
          <span className={`max-w-[40%] shrink-0 truncate ${fieldLabelClass}`}>
            {def.label}
          </span>
          {text ? (
            <span className="min-w-0 flex-1 truncate text-ctl font-semibold text-white">
              {text}
            </span>
          ) : (
            <>
              <span className="min-w-0 flex-1 truncate text-ctl text-white/30">
                選ぶ
              </span>
              <span className="shrink-0 text-ctl-sm text-white/30">
                {inputOptions(def, selected).length} 件から
              </span>
              <ChevronRightIcon
                aria-hidden
                className="size-icon-sm shrink-0 text-white/40"
              />
            </>
          )}
        </button>
        {text && (
          <button
            type="button"
            onClick={() => setValue(def.id, null)}
            disabled={disabled}
            aria-label={`${def.label}の選択を外す`}
            className={`${iconButtonClass} mr-1 text-white/40 hover:bg-white/10 hover:text-white disabled:opacity-50`}
          >
            <CloseIcon className="size-icon-sm" />
          </button>
        )}
      </div>
    );
  };

  /** 選択肢の少ない select。チップを並べ、所有者は「＋ 追加」で足せる */
  const renderSelectChips = (def: FieldDef) => {
    const selected = selectedOf(def.id);
    // archived の選択肢は、既に選ばれているときだけ外せるように出す
    const options = inputOptions(def, selected);
    return (
      <div className="flex flex-wrap gap-ctl-gap">
        {options.map((o) => (
          <Chip
            key={o.id}
            selected={selected.includes(o.id)}
            onClick={() => toggleOption(def, o.id)}
            disabled={disabled}
          >
            {o.label}
            {o.archived && <span className="ml-1 text-white/40">(非表示)</span>}
          </Chip>
        ))}
        {onAddOption &&
          (def.options?.length ?? 0) < MAX_FIELD_OPTIONS &&
          (addingFieldId === def.id ? (
            <>
              <span className="flex w-full items-center gap-ctl-gap">
                <input
                  type="text"
                  value={optionDraft}
                  onChange={(e) => setOptionDraft(e.target.value)}
                  onKeyDown={(e) => {
                    // IME 変換中の Enter は変換確定なので無視する
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter") {
                      e.preventDefault();
                      submitAddOption(def.id);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      cancelAddOption();
                    }
                  }}
                  disabled={disabled}
                  autoFocus
                  maxLength={MAX_TAG_LENGTH}
                  placeholder="選択肢の名前"
                  aria-label={`${def.label}に選択肢を追加`}
                  className={`min-w-0 flex-1 ${inputClass}`}
                />
                <Chip
                  variant="dashed"
                  onClick={() => submitAddOption(def.id)}
                  disabled={disabled || isBlankOptionLabel(optionDraft)}
                >
                  追加
                </Chip>
                <Chip onClick={cancelAddOption} disabled={disabled}>
                  キャンセル
                </Chip>
              </span>
              {draftPending && (
                <p className={`w-full ${hintClass} text-amber-200/70`}>
                  追加を押してください
                </p>
              )}
            </>
          ) : (
            <Chip
              variant="dashed"
              onClick={() => {
                setAddingFieldId(def.id);
                setOptionDraft("");
              }}
              disabled={disabled}
            >
              ＋ 追加
            </Chip>
          ))}
      </div>
    );
  };

  /** 数値・時間の 1 欄。ラベルは欄の上、単位は枠の中の右 */
  const renderNumeric = (def: FieldDef) => {
    const current = valueOf(def.id);
    if (def.type === "number") {
      const raw =
        current?.$type === "net.shino3.trailcast.post#numberValue"
          ? current.value
          : "";
      // 表示は生のまま。判定は保存時 (sanitizeValue) と同じ正規化後の値で行う
      const normalized = normalizeDecimalInput(raw);
      const invalid = normalized !== "" && !DECIMAL_PATTERN.test(normalized);
      const tooLong = normalized.length > MAX_NUMBER_VALUE_LENGTH;
      return (
        <div key={def.id} className="min-w-0">
          <label className={`mb-ctl-gap block truncate ${fieldLabelClass}`}>
            {def.label}
          </label>
          <label className={`${searchBoxClass} has-disabled:opacity-50`}>
            <input
              type="text"
              inputMode="decimal"
              value={raw}
              maxLength={MAX_NUMBER_VALUE_LENGTH}
              disabled={disabled}
              aria-label={def.label}
              // scale は表示のヒントだけ。丸めない
              placeholder={def.scale ? `0.${"0".repeat(def.scale)}` : "0"}
              onChange={(e) => {
                // IME 変換中に書き換わらないよう、ここでは正規化しない
                const value = e.target.value;
                setValue(
                  def.id,
                  value
                    ? {
                        $type: "net.shino3.trailcast.post#numberValue",
                        field: def.id,
                        value,
                      }
                    : null,
                );
              }}
              className="min-w-0 flex-1 bg-transparent text-input text-white placeholder-white/20 outline-none"
            />
            {def.unit && (
              <span className="shrink-0 text-ctl-sm text-white/50">
                {def.unit}
              </span>
            )}
          </label>
          {invalid ? (
            <p className={`mt-1 ${hintClass} text-red-400`}>
              数字で入力してください
            </p>
          ) : (
            tooLong && (
              <p className={`mt-1 ${hintClass} text-red-400`}>
                {MAX_NUMBER_VALUE_LENGTH} 文字以内で入力してください
              </p>
            )
          )}
        </div>
      );
    }
    const raw = durations[def.id] ?? "";
    const invalid = parseDurationInput(raw) === "invalid";
    return (
      <div key={def.id} className="min-w-0">
        <label className={`mb-ctl-gap block truncate ${fieldLabelClass}`}>
          {def.label}
        </label>
        <input
          type="text"
          inputMode="text"
          value={raw}
          disabled={disabled}
          placeholder="1:23:45 / 83分"
          aria-label={def.label}
          onChange={(e) => changeDuration(def.id, e.target.value)}
          className={`w-full ${inputClass}`}
        />
        {invalid && (
          <p className={`mt-1 ${hintClass} text-red-400`}>
            時間の形式で入力してください（例: 1:23:45、83分）
          </p>
        )}
      </div>
    );
  };

  const renderSingle = (def: FieldDef) => {
    const current = valueOf(def.id);
    return (
      <div key={def.id}>
        <label className={`mb-ctl-gap block ${fieldLabelClass}`}>{def.label}</label>
        {def.type === "select" && renderSelectChips(def)}
        {def.type === "text" && (
          <input
            type="text"
            value={
              current?.$type === "net.shino3.trailcast.post#textValue"
                ? current.text
                : ""
            }
            maxLength={MAX_TEXT_VALUE_LENGTH}
            disabled={disabled}
            onChange={(e) => {
              const text = e.target.value;
              setValue(
                def.id,
                text
                  ? {
                      $type: "net.shino3.trailcast.post#textValue",
                      field: def.id,
                      text,
                    }
                  : null,
              );
            }}
            className={`w-full ${inputClass}`}
          />
        )}
      </div>
    );
  };

  const pickerDef = defs.find((d) => d.id === pickerFieldId);
  const pickerSelected = pickerDef ? selectedOf(pickerDef.id) : [];
  const pickerUsage = pickerDef ? usage?.[pickerDef.id] : undefined;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="shrink-0 text-ctl-sm text-white/40">
          記録項目（すべて任意）
        </span>
        <span aria-hidden className="flex-1 border-t border-line" />
      </div>

      {segments.map((seg) => {
        if (seg.kind === "picker") {
          return (
            <div key={seg.defs[0].id} className="flex flex-col gap-ctl-gap">
              {seg.defs.map(renderPickerRow)}
            </div>
          );
        }
        if (seg.kind === "pair") {
          return (
            <div key={seg.defs[0].id} className="grid grid-cols-2 gap-ctl-gap">
              {seg.defs.map(renderNumeric)}
            </div>
          );
        }
        return renderSingle(seg.def);
      })}

      {/* 閉じている間も置いておく (開いた状態で mount すると履歴の積み方がずれる) */}
      <OptionPickerSheet
        open={pickerDef !== undefined}
        onClose={() => setPickerFieldId(null)}
        fieldLabel={pickerDef?.label ?? ""}
        items={
          pickerDef
            ? orderByUsage(
                inputOptions(pickerDef, pickerSelected),
                pickerUsage,
              ).map((o) => ({
                id: o.id,
                label: o.label,
                count: pickerUsage?.[o.id] ?? 0,
                archived: o.archived,
              }))
            : []
        }
        selected={pickerSelected}
        multiple={Boolean(pickerDef?.multiple)}
        onToggle={(id) => pickerDef && toggleOption(pickerDef, id)}
        countUnit="回"
        sectionLabel="よく使う順（このスレッドで）"
        onAdd={
          onAddOption && pickerDef
            ? (label) => onAddOption(pickerDef.id, label)
            : undefined
        }
        addDisabled={(pickerDef?.options?.length ?? 0) >= MAX_FIELD_OPTIONS}
        doneLabel={pickerDef?.multiple ? "決定" : undefined}
      />
    </div>
  );
}
