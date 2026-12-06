"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { CheckIcon, CloseIcon } from "@/components/ui/icons";

type ChipVariant = "default" | "dashed" | "amber";

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** 渡したときだけ aria-pressed を付ける */
  selected?: boolean;
  /** ラベルの後ろに出す件数 */
  count?: number;
  /** dashed: 未設定・追加・ほか N 件・+N。amber: 未記録 */
  variant?: ChipVariant;
  /** 入力画面では非表示の選択肢 (文字を薄くする) */
  dim?: boolean;
  /** md: 40px (選ぶチップ)。sm: 32px (+N など。当たり判定は縦 40px) */
  size?: "md" | "sm";
  /** selected のとき先頭に ✓ を出す */
  showCheck?: boolean;
}

function chipColor(variant: ChipVariant, selected: boolean, dim: boolean) {
  if (variant === "amber") {
    return selected
      ? "border-amber-400 bg-amber-400 text-amber-950"
      : "border-dashed border-amber-400/40 text-amber-300 hover:bg-amber-400/10";
  }
  if (selected) return "border-line-on bg-fill-on text-indigo-100";
  if (variant === "dashed") {
    return "border-dashed border-line-strong text-indigo-300 hover:bg-indigo-500/10";
  }
  return `border-transparent bg-fill hover:bg-white/10 hover:text-white/90 ${
    dim ? "text-white/40" : "text-white/60"
  }`;
}

function countColor(variant: ChipVariant, selected: boolean) {
  if (variant === "amber") return selected ? "text-amber-950/70" : "text-amber-300/60";
  if (selected) return "text-indigo-200/60";
  return variant === "dashed" ? "text-indigo-300/60" : "text-white/30";
}

/**
 * 選ぶチップ (絞り込み・入力・タグ候補)。高さ・余白・文字はトークンで決まる。
 * 枠の無い見た目でも透明の枠を持たせ、文字の開始位置を入力欄と揃える
 */
export function Chip({
  selected,
  count,
  variant = "default",
  dim = false,
  size = "md",
  showCheck = true,
  className = "",
  children,
  type = "button",
  ...rest
}: ChipProps) {
  const on = Boolean(selected);
  const sizeClass =
    size === "sm"
      ? "tap-target h-ctl-sm px-ctl-px-sm text-ctl-sm"
      : "h-ctl-md px-ctl-px text-ctl";
  return (
    <button
      type={type}
      aria-pressed={selected === undefined ? undefined : on}
      className={`inline-flex max-w-full shrink-0 items-center gap-1.5 rounded-full border font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${sizeClass} ${chipColor(
        variant,
        on,
        dim,
      )} ${className}`}
      {...rest}
    >
      {on && showCheck && (
        <CheckIcon
          aria-hidden
          className={`-ml-0.5 size-icon-sm shrink-0 ${
            variant === "amber" ? "" : "text-indigo-300"
          }`}
        />
      )}
      <span className="min-w-0 truncate">{children}</span>
      {count !== undefined && (
        <span className={`shrink-0 tabular-nums ${countColor(variant, on)}`}>
          {count}
        </span>
      )}
    </button>
  );
}

/**
 * × で外せるチップ (選択済みのタグ・条件)。高さ 32px、× の当たり判定は 40px 四方。
 * 本体と × は兄弟の button にする (入れ子にしない)
 */
export function RemovableChip({
  label,
  icon,
  onRemove,
  removeLabel,
  onClick,
  disabled,
  className = "",
}: {
  label: ReactNode;
  icon?: ReactNode;
  onRemove: () => void;
  /** × の aria-label */
  removeLabel: string;
  /** 本体を押したとき。無ければ本体は押せない */
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const body = (
    <>
      {icon}
      <span className="min-w-0 truncate">{label}</span>
    </>
  );
  return (
    <span
      className={`inline-flex h-ctl-sm max-w-full items-center overflow-visible rounded-full border border-line-on bg-fill-on pl-ctl-px-sm text-ctl-sm font-medium text-indigo-100 ${className}`}
    >
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          className="tap-target flex min-w-0 items-center gap-1 self-stretch disabled:cursor-not-allowed"
        >
          {body}
        </button>
      ) : (
        <span className="flex min-w-0 items-center gap-1">{body}</span>
      )}
      <button
        type="button"
        onClick={onRemove}
        disabled={disabled}
        aria-label={removeLabel}
        className="-my-1 flex size-ctl-md shrink-0 items-center justify-center rounded-full text-indigo-300/70 transition hover:text-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <CloseIcon className="size-icon-sm" />
      </button>
    </span>
  );
}
