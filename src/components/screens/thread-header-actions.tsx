"use client";

import { useEffect, useRef, useState } from "react";
import { overlayButtonStyle } from "@/components/ui/app-header";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { StarIcon } from "@/components/ui/icons";
import { useModalHistory } from "@/lib/use-modal-history";

interface Props {
  progress: number;
  modalOpen: boolean;
  viewer: "owner" | "other" | "guest" | "recovering";
  bookmarkRkey: string | null | undefined;
  bookmarkBusy: boolean;
  onBookmark: () => void;
  onShare: () => void;
  onLogin: () => void;
  onEdit: () => void;
}

export function ThreadHeaderActions({
  progress, modalOpen, viewer, bookmarkRkey, bookmarkBusy, onBookmark, onShare, onLogin, onEdit,
}: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  // シートの閉じ際には次のモーダルが既にあり、背面へはフォーカスを戻せない。
  useEffect(() => {
    if (modalOpen || !returnFocus.current) return;
    returnFocus.current = false;
    trigger.current?.focus({ preventScroll: true });
  }, [modalOpen]);

  // シートの履歴を戻してから共有・編集のモーダルを開く。
  const close = () => setOpen(false);
  const dismiss = useModalHistory(
    open && viewer !== "recovering" ? "thread-actions" : null,
    close,
  );
  const select = (action: () => void) => {
    dismiss(() => {
      close();
      returnFocus.current = true;
      action();
    });
  };

  const saved = Boolean(bookmarkRkey);
  const style = overlayButtonStyle(progress);
  const button =
    "inline-flex h-ctl-md min-w-ctl-md shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-ctl-px-sm text-ctl font-medium text-white transition hover:bg-white/10 disabled:opacity-50";
  const actions = (sheet: boolean) => {
    const props = {
      className: sheet ? "flex h-ctl-lg w-full items-center gap-2 text-ctl text-white disabled:opacity-50" : button,
      style: sheet ? undefined : style,
    };
    return (
      <>
        {viewer === "other" && (
          <button
            {...props}
            onClick={onBookmark}
            disabled={bookmarkRkey === undefined || bookmarkBusy}
            aria-label="ブックマークに保存"
            aria-pressed={saved}
          >
            <StarIcon filled={saved} className={`size-icon-md ${saved ? "text-amber-300" : ""}`} />
            {sheet ? (
              <span>ブックマーク</span>
            ) : (
              <>
                <span className="@min-[40rem]:hidden">保存</span>
                <span className="hidden @min-[40rem]:inline">ブックマーク</span>
              </>
            )}
          </button>
        )}
        <button {...props} onClick={sheet ? () => select(onShare) : onShare}>共有</button>
        {viewer === "guest" && (
          <button {...props} onClick={sheet ? () => select(onLogin) : onLogin}>ログイン</button>
        )}
        {viewer === "owner" && (
          <button {...props} onClick={sheet ? () => select(onEdit) : onEdit}>編集</button>
        )}
      </>
    );
  };

  // 戻る・ホーム・星付き保存・共有・自分と余白で約 19rem。文字拡大にも追従する。
  if (viewer === "recovering") {
    if (open) setOpen(false);
    return actions(false);
  }
  return (
    <>
      <div className="hidden shrink-0 items-center gap-1 @min-[19rem]:flex">
        {actions(false)}
      </div>
      <button
        ref={trigger}
        className={`${button} @min-[19rem]:hidden`}
        style={style}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        操作
      </button>
      <BottomSheet open={open} onClose={() => dismiss(close)} title="操作" triggerRef={trigger}>
        {actions(true)}
      </BottomSheet>
    </>
  );
}
