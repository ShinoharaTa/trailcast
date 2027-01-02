"use client";

import { useRef, useState } from "react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { SettingsIcon, UserIcon } from "@/components/ui/icons";
import { getUserProfileHref } from "@/lib/app-routes";
import { isModifiedClick } from "@/lib/modified-click";
import { useAuthStore } from "@/lib/stores/auth-store";
import type { NavigationProps } from "@/lib/use-navigation";

interface AccountLinksProps {
  navigate: NavigationProps["navigate"];
  className: string;
  /** 文字の前にアイコンを置くときの class。省略時は文字だけ */
  iconClassName?: string;
  style?: React.CSSProperties;
  /** 通常のクリックで遷移したあとに呼ぶ */
  onNavigated?: () => void;
}

/** 自分のプロフィールと設定へのリンク。プロフィールは handle が分かるまで出さない */
export function AccountLinks({
  navigate,
  className,
  iconClassName,
  style,
  onNavigated,
}: AccountLinksProps) {
  const handle = useAuthStore((s) => s.handle);
  const follow = (e: React.MouseEvent, go: () => void) => {
    if (isModifiedClick(e)) return;
    e.preventDefault();
    go();
    onNavigated?.();
  };
  return (
    <>
      {handle && (
        <a
          href={getUserProfileHref(handle)}
          onClick={(e) =>
            follow(e, () => navigate("user-profile", { userIdentifier: handle }))
          }
          style={style}
          className={className}
        >
          {iconClassName && <UserIcon className={iconClassName} />}
          プロフィール
        </a>
      )}
      <a
        href="/settings"
        onClick={(e) => follow(e, () => navigate("settings"))}
        style={style}
        className={className}
      >
        {iconClassName && <SettingsIcon className={iconClassName} />}
        設定
      </a>
    </>
  );
}

/** 共通ヘッダのアカウント導線。狭い幅では「自分」のシートにまとめる */
export function AccountMenu({
  navigate,
  style,
  overlay,
}: {
  overlay: boolean;
  navigate: NavigationProps["navigate"];
  style?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemClass =
    "inline-flex h-ctl-md shrink-0 items-center rounded-full px-ctl-px-sm text-ctl font-medium text-white transition hover:bg-white/10";

  return (
    <>
      <div className={`hidden shrink-0 items-center gap-1 ${overlay ? "@min-[40rem]:flex" : "sm:flex"}`}>
        <AccountLinks navigate={navigate} style={style} className={itemClass} />
      </div>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        style={style}
        className={`${itemClass} ${overlay ? "@min-[40rem]:hidden" : "sm:hidden"}`}
      >
        自分
      </button>
      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        triggerRef={buttonRef}
        title="自分"
        historyKind="account"
      >
        <AccountLinks
          navigate={navigate}
          // 遷移でシートのエントリは置き換わっている。同じ画面が残る遷移でもシートは閉じる
          onNavigated={() => setOpen(false)}
          iconClassName="size-icon-md text-white/50"
          className="flex h-ctl-lg items-center gap-3 border-b border-line-subtle text-ctl font-medium text-white last:border-b-0"
        />
      </BottomSheet>
    </>
  );
}
