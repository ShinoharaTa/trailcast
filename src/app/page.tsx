"use client";

import { useEffect } from "react";
import { LandingScreen } from "@/components/screens/landing-screen";
import { LoginScreen } from "@/components/screens/login-screen";
import { AuthCallbackScreen } from "@/components/screens/auth-callback-screen";
import { HomeScreen } from "@/components/screens/home-screen";
import { ThreadCreateScreen } from "@/components/screens/thread-create-screen";
import { ThreadDetailScreen } from "@/components/screens/thread-detail-screen";
import { UserProfileScreen } from "@/components/screens/user-profile-screen";
import { SettingsScreen } from "@/components/screens/settings-screen";
import type { ScreenId } from "@/lib/app-routes";
import { useNavigation } from "@/lib/use-navigation";
import { useAuthStore, watchAuthReconnect } from "@/lib/stores/auth-store";

// 未認証だと操作できない画面（URL は保持したまま LoginScreen に差し替える）
const AUTH_REQUIRED_SCREENS: ReadonlySet<ScreenId> = new Set<ScreenId>([
  "thread-create",
  "settings",
]);

export default function Page() {
  const { currentScreen, params, navigate, back, backPath } = useNavigation();
  const { isAuthenticated, isLoading, needsRetry, needsLogin, restore, logout } = useAuthStore();

  useEffect(() => {
    void restore();
    return watchAuthReconnect();
  }, [restore]);

  const nav = { navigate, back, backPath, params };

  const publicView = currentScreen === "thread-detail" || currentScreen === "user-profile";
  const loginAgain = () => {
    void logout();
    navigate("login", {}, { replace: currentScreen === "auth-callback", reset: true });
  };
  const notice = (
    <>
      <p role="status" className="text-sm text-white/75">
        {needsRetry
          ? "ログイン状態を確認できませんでした。通信状況を確認して、もう一度お試しください。"
          : "もう一度ログインしてください。"}
      </p>
      <div className="flex shrink-0 flex-wrap justify-center items-center gap-3 text-sm font-semibold">
        {needsRetry && (
          <button
            type="button"
            onClick={restore}
            disabled={isLoading}
            className="rounded-xl bg-indigo-500 px-4 py-3 text-white disabled:opacity-50"
          >
            もう一度試す
          </button>
        )}
        <button type="button" onClick={loginAgain} className="px-2 py-3 text-indigo-300">
          ログインし直す
        </button>
      </div>
    </>
  );

  if (needsRetry && !publicView && currentScreen !== "login") {
    return (
      <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 px-5 text-center">
        {notice}
      </main>
    );
  }

  // OAuth コールバック (`/auth/callback?code=...`) は initAuth() が処理中の
  // ローディング表示を出しつつ、終わったら home に戻る。
  if (currentScreen === "auth-callback") {
    return (
      <main>
        <AuthCallbackScreen {...nav} />
      </main>
    );
  }

  if (isLoading && !needsRetry) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="size-8 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
          <p className="text-sm text-white/40">読み込み中...</p>
        </div>
      </div>
    );
  }

  // 再ログイン待ちのホームは、LP と同じ画面 (戻る先もホームなのでナビは出さない)
  if (needsLogin && currentScreen === "home") {
    return (
      <main>
        <LandingScreen />
      </main>
    );
  }

  // /login を直接叩いたときは常にログインフォーム
  if (currentScreen === "login" || (needsLogin && !publicView)) {
    return (
      <main>
        <LoginScreen {...nav} />
      </main>
    );
  }

  // 書き込み系は未認証なら LoginScreen にフォールバック（URL はそのまま残す）
  if (!isAuthenticated && AUTH_REQUIRED_SCREENS.has(currentScreen)) {
    return (
      <main>
        <LoginScreen {...nav} />
      </main>
    );
  }

  return (
    <main>
      {publicView && (needsRetry || needsLogin) && (
        // 詳細は固定のヘッダが重なるので、その分を空ける
        <aside
          className={`border-b border-white/10 bg-white/5 px-4 pb-3 ${
            currentScreen === "thread-detail" ? "pt-16" : "pt-3"
          }`}
        >
          <div className="mx-auto flex max-w-3xl flex-col items-center gap-2 sm:flex-row sm:justify-between sm:gap-5">
            {notice}
          </div>
        </aside>
      )}
      {currentScreen === "home" && <HomeScreen {...nav} />}
      {currentScreen === "thread-create" && <ThreadCreateScreen {...nav} />}
      {currentScreen === "thread-detail" && <ThreadDetailScreen {...nav} />}
      {currentScreen === "user-profile" && <UserProfileScreen {...nav} />}
      {currentScreen === "settings" && <SettingsScreen {...nav} />}
    </main>
  );
}
