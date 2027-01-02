"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { stripStaleModalMark } from "@/lib/modal-history-state";
import { createNavTracker, type NavTracker } from "@/lib/nav-history";
import {
  canonicalPathname,
  parsePathname,
  screenToPathname,
  type Route,
  type ScreenId,
  type ScreenParams,
} from "@/lib/app-routes";

export type { ScreenId, ScreenParams } from "@/lib/app-routes";

export interface NavigateOptions {
  replace?: boolean;
  /** 遷移先を「戻る」の起点にする。ログイン・ログアウト・削除のあとに使う */
  reset?: boolean;
}

export interface NavigationProps {
  navigate: (
    screen: ScreenId,
    params?: ScreenParams,
    options?: NavigateOptions,
  ) => void;
  /** 1 つ前の画面へ戻る。戻り先を確認できなければホームへ replace する */
  back: () => void;
  /** 「戻る」の行き先のパス。確認できる戻り先が無ければ null */
  backPath: string | null;
  params: ScreenParams;
}

/** back() のあと popstate が来ないとき、ボタンを押せる状態に戻すまでの時間 */
const BACK_TIMEOUT_MS = 1000;

function readPathname(): string {
  if (typeof window === "undefined") return "/";
  return canonicalPathname(window.location.pathname);
}

/**
 * URL パスを唯一の出所として画面状態を管理する。
 * Next.js のルータは使わず（output: "export" との兼ね合い）、
 * history API を直接叩き popstate で同期する。
 *
 * アプリ内の「戻る」は、この文書で積んだ画面にだけ戻る (nav-history)。直リンクや再読み込みの
 * あとはホームへ replace し、外部サイトへは出さない。ブラウザの戻る/進むには手を加えない。
 */
export function useNavigation() {
  const [route, setRoute] = useState<Route>({ screen: "home", params: {} });
  const [backPath, setBackPath] = useState<string | null>(null);
  const trackerRef = useRef<NavTracker | null>(null);
  // popstate の中で現在のパスと比べるため、state とは別に持つ
  const pathnameRef = useRef("/");
  const backTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    const tracker = createNavTracker(window.history);
    trackerRef.current = tracker;
    const current = readPathname();
    pathnameRef.current = current;
    setRoute(parsePathname(current));

    // モーダルを開いたままリロード / 外部遷移した場合、そのエントリの印が残る。
    // 残ったままだと紛らわしいので外しておく
    stripStaleModalMark(window.history);
    tracker.start(current);

    const onPop = () => {
      // 「進む」で閉じたモーダルのエントリに着いたら、モーダルは開き直さず印だけ外す
      stripStaleModalMark(window.history);
      const p = readPathname();
      // パスが同じでも現在の画面は動きうるので、下の早期 return より前に同期する
      if (tracker.sync(p)) return;
      setBackPath(tracker.parentPath(p));
      // モーダルのエントリを戻っただけ (パスは同じ) なら画面を作り直さない
      if (p === pathnameRef.current) return;
      pathnameRef.current = p;
      setRoute(parsePathname(p));
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      trackerRef.current = null;
    };
  }, []);

  const navigate = useCallback<NavigationProps["navigate"]>(
    (screen, newParams = {}, options) => {
      const nextPath = screenToPathname(screen, newParams);
      const tracker = trackerRef.current;
      if (tracker) {
        if (nextPath !== pathnameRef.current) tracker.go(nextPath, options);
        else if (options?.reset) tracker.start(nextPath);
        setBackPath(tracker.parentPath(nextPath));
      }
      pathnameRef.current = nextPath;
      setRoute(parsePathname(nextPath));
      window.scrollTo(0, 0);
    },
    [],
  );

  const back = useCallback(() => {
    const tracker = trackerRef.current;
    if (tracker?.back(pathnameRef.current)) {
      window.clearTimeout(backTimerRef.current);
      backTimerRef.current = window.setTimeout(tracker.cancelBack, BACK_TIMEOUT_MS);
      return;
    }
    navigate("home", {}, { replace: true });
  }, [navigate]);

  return {
    currentScreen: route.screen,
    params: route.params,
    navigate,
    back,
    backPath,
  };
}
