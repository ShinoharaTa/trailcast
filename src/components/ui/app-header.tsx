"use client";

import { AccountMenu } from "@/components/ui/account-links";
import { ChevronLeftIcon, HomeIcon, TrailcastMarkIcon } from "@/components/ui/icons";
import { screenToPathname } from "@/lib/app-routes";
import { isModifiedClick } from "@/lib/modified-click";
import { useAuthStore } from "@/lib/stores/auth-store";
import type { NavigationProps } from "@/lib/use-navigation";

/** カバー画像に重なるボタンの下地。スクロールでヘッダの背景が出るにつれて消す */
export function overlayButtonStyle(progress: number): React.CSSProperties {
  const blur = progress < 0.95 ? "blur(6px)" : undefined;
  return {
    backgroundColor: `rgba(0,0,0,${0.55 * (1 - progress)})`,
    backdropFilter: blur,
    WebkitBackdropFilter: blur,
  };
}

interface AppHeaderProps
  extends Pick<NavigationProps, "navigate" | "back" | "backPath"> {
  title?: string;
  /** 画面固有の操作 */
  actions?: React.ReactNode;
  /** false でアカウント導線を出さない (ログイン画面) */
  account?: boolean;
  /** 渡すと画面上部に固定し、本文に重ねる。0 = 透過、1 = 背景とタイトルを表示 */
  overlayProgress?: number;
}

/**
 * ホーム以外の画面の先頭に置く共通の 1 行。戻る・ホーム・タイトル・画面固有の操作・アカウント導線。
 *
 * 「戻る」の行き先がホームのとき (戻り先を確認できないときを含む) は、ホームへのリンクと
 * 同じ行き先になるので、「ホームへ」1 つにまとめる。
 */
export function AppHeader({
  navigate,
  back,
  backPath,
  title,
  actions,
  account = true,
  overlayProgress,
}: AppHeaderProps) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const overlay = overlayProgress !== undefined;
  const progress = overlayProgress ?? 1;
  const style = overlay ? overlayButtonStyle(progress) : undefined;
  const hasBack = backPath !== null && backPath !== "/";
  const HomeGlyph = isAuthenticated ? HomeIcon : TrailcastMarkIcon;

  const linkClass =
    "inline-flex h-ctl-md min-w-ctl-md shrink-0 items-center justify-center gap-1 rounded-full text-ctl font-medium text-white transition hover:bg-white/10";
  // 固定行は狭い幅ではアイコンだけにし、タイトルの幅を残す
  const labelledClass = overlay ? "@min-[40rem]:pl-2 @min-[40rem]:pr-3" : "pl-2 pr-3";
  const labelClass = overlay ? "hidden @min-[40rem]:inline" : "";

  const onBack = (e: React.MouseEvent) => {
    if (isModifiedClick(e)) return;
    e.preventDefault();
    // 続けて押した 2 回目は、着いた画面の「戻る」に当たっても無視する
    if (e.detail > 1) return;
    back();
  };

  const row = (
    <>
      {hasBack && (
        <a
          href={backPath}
          onClick={onBack}
          aria-label="戻る"
          title="戻る"
          style={style}
          className={`${linkClass} ${labelledClass}`}
        >
          <ChevronLeftIcon className="size-icon-md" />
          <span className={labelClass}>戻る</span>
        </a>
      )}
      <a
        href={screenToPathname("home")}
        onClick={
          hasBack
            ? (e) => {
                if (isModifiedClick(e)) return;
                e.preventDefault();
                navigate("home");
              }
            : onBack
        }
        aria-label="ホームへ"
        title="ホームへ"
        style={style}
        className={`${linkClass} ${hasBack ? "" : labelledClass}`}
      >
        <HomeGlyph className="size-icon-md" />
        {!hasBack && <span className={labelClass}>ホームへ</span>}
      </a>

      {title ? (
        <h2
          className={`min-w-0 flex-1 truncate text-[15px] font-semibold text-white ${overlay ? "@max-[21rem]:invisible" : "px-1"}`}
          style={{ opacity: Math.max(0, progress * 1.4 - 0.4) }}
          aria-hidden={progress < 0.3}
        >
          {title}
        </h2>
      ) : (
        <div className="flex-1" />
      )}

      {actions}
      {account && isAuthenticated && <AccountMenu navigate={navigate} style={style} overlay={overlay} />}
    </>
  );

  if (!overlay) {
    return <div className="-mx-2 flex h-ctl-md items-center gap-1">{row}</div>;
  }

  return (
    <div className="@container pointer-events-none fixed inset-x-0 top-0 z-40">
      {/* 背景層 (フェードのみ。位置移動なし) */}
      <div
        className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-surface-950 from-0% via-surface-950/85 via-55% to-transparent backdrop-blur-md [mask-image:linear-gradient(to_bottom,black_65%,transparent_100%)]"
        style={{ opacity: progress }}
        aria-hidden
      />
      <div className="pointer-events-auto relative mx-auto flex h-14 max-w-3xl items-center gap-1 px-3 @max-[19rem]:px-2">
        {row}
      </div>
    </div>
  );
}
