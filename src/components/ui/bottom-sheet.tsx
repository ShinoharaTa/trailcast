"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseIcon } from "@/components/ui/icons";
import { iconButtonClass } from "@/components/ui/ui-classes";
import { useModalHistory } from "@/lib/use-modal-history";
import { useVisualViewport } from "@/lib/use-visual-viewport";

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** 題の右に小さく出す (件数など) */
  subtitle?: string;
  children: ReactNode;
  /** 下部に固定表示する領域 */
  footer?: ReactNode;
  /** true で高さを固定する (検索で中身が減っても縮まない) */
  tall?: boolean;
  /**
   * 渡すと history に 1 エントリ積み、端末の「戻る」でこのシートだけを閉じる。
   * 親のモーダルが履歴を持っていて、その中で開くシートに渡す
   */
  historyKind?: string;
}

// 開いているシート (開いた順)。ESC は一番上のシートだけが受ける。
// body の overflow は最初のシートが開く前の値を持ち、最後のシートが閉じたら戻す
// (入れ子のシートは閉じる順が前後しうるため)
const openSheets: object[] = [];
let overflowBeforeSheets = "";

// 最後の領域 (footer か本文) に付ける下余白。Modal の safeBottom と同じ式
const safeBottom = "pb-[max(--spacing(6),env(safe-area-inset-bottom))] sm:pb-8";

/**
 * 画面の下端から出るシート。Modal (z-50) の上、Lightbox (z-60) の下に重なる。
 * 閉じ方は背景・×・ESC・端末の「戻る」(historyKind を渡したとき)。
 * ESC は capture で受けて止めるので、下の Modal は閉じない。
 * Modal の背景 (backdrop-blur) の中では fixed がずれるので、body に portal で出す
 */
export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  tall = false,
  historyKind,
}: BottomSheetProps) {
  const viewport = useVisualViewport(open);
  const dismiss = useModalHistory(open ? (historyKind ?? null) : null, onClose);
  const requestClose = () => {
    if (historyKind) dismiss(onClose);
    else onClose();
  };
  // ESC のハンドラを開くたびに付け直さないよう、最新の閉じる処理を ref で持つ
  const requestCloseRef = useRef(requestClose);
  useEffect(() => {
    requestCloseRef.current = requestClose;
  });

  useEffect(() => {
    if (!open) return;
    const token = {};
    if (openSheets.length === 0) {
      overflowBeforeSheets = document.body.style.overflow;
    }
    openSheets.push(token);
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // シートの上に開いたシートがあれば、そちらに任せる
      if (openSheets[openSheets.length - 1] !== token) return;
      // 下の Modal の ESC (window の bubble) に届かせない
      e.preventDefault();
      e.stopPropagation();
      requestCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      openSheets.splice(openSheets.indexOf(token), 1);
      if (openSheets.length === 0) {
        document.body.style.overflow = overflowBeforeSheets;
      }
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
      style={
        viewport
          ? ({
              top: viewport.offsetTop,
              height: viewport.height,
              "--sheet-vh": `${viewport.height}px`,
            } as React.CSSProperties)
          : undefined
      }
      className={`fixed inset-x-0 z-[55] flex items-end justify-center bg-black/60 ${
        viewport ? "" : "top-0 h-[100dvh]"
      }`}
    >
      <div
        className={`flex w-full max-w-2xl animate-sheet-in flex-col rounded-t-panel border-t border-line bg-surface-900 shadow-2xl motion-reduce:animate-none ${
          viewport
            ? tall
              ? "h-[calc(var(--sheet-vh)*0.92)]"
              : "max-h-[calc(var(--sheet-vh)*0.88)]"
            : tall
              ? "h-[92dvh]"
              : "max-h-[88dvh]"
        }`}
      >
        <div aria-hidden className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-white/20" />
        <div className="flex shrink-0 items-center gap-2 pb-3 pl-gutter pr-3 pt-2 sm:pl-8">
          <h2 className="min-w-0 truncate text-lg font-bold text-white">{title}</h2>
          {subtitle && (
            <span className="shrink-0 text-ctl-sm text-white/40">{subtitle}</span>
          )}
          <button
            type="button"
            onClick={requestClose}
            aria-label="閉じる"
            className={`${iconButtonClass} ml-auto text-white/50 hover:bg-white/10 hover:text-white`}
          >
            <CloseIcon className="size-icon-md" />
          </button>
        </div>
        <div
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-gutter sm:px-8 ${
            footer ? "pb-4" : safeBottom
          }`}
        >
          {children}
        </div>
        {footer && (
          <div
            className={`shrink-0 border-t border-line-subtle px-gutter pt-4 sm:px-8 ${safeBottom}`}
          >
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
