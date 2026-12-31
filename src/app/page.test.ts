import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import Page from "./page";

const state = vi.hoisted(() => ({ currentScreen: "", needsRetry: false, needsLogin: false }));
vi.mock("@/lib/use-navigation", () => ({ useNavigation: () => state }));
vi.mock("@/lib/stores/auth-store", () => ({ useAuthStore: () => state }));
vi.mock("@/components/screens/thread-detail-screen", () => ({ ThreadDetailScreen: () => "公開スレッド" }));
vi.mock("@/components/screens/user-profile-screen", () => ({ UserProfileScreen: () => "プロフィール" }));
vi.mock("@/components/screens/login-screen", () => ({ LoginScreen: () => "フォーム" }));
vi.mock("@/components/screens/home-screen", () => ({ HomeScreen: () => null }));
vi.mock("@/components/screens/thread-create-screen", () => ({ ThreadCreateScreen: () => null }));
vi.mock("@/components/screens/settings-screen", () => ({ SettingsScreen: () => null }));
vi.mock("@/components/screens/auth-callback-screen", () => ({ AuthCallbackScreen: () => null }));

it.each([
  ["thread-detail", "公開スレッド"],
  ["user-profile", "プロフィール"],
])("%s は通信断でも失効後も閲覧できる", (screen, content) => {
  state.currentScreen = screen;
  for (const retry of [true, false]) {
    state.needsRetry = retry;
    state.needsLogin = !retry;
    const html = renderToStaticMarkup(createElement(Page));
    expect(html).toContain(content);
    expect(html).toContain("ログインし直す");
    expect(html).toContain(retry ? "もう一度試す" : "もう一度ログインしてください。");
  }
});
