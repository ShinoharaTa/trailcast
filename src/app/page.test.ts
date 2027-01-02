import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";

const state = vi.hoisted(() => ({
  currentScreen: "",
  needsRetry: false,
  needsLogin: false,
  isLoading: false,
  isAuthenticated: false,
}));
vi.mock("@/lib/use-navigation", () => ({ useNavigation: () => state }));
vi.mock("@/lib/stores/auth-store", () => ({ useAuthStore: () => state }));
vi.mock("@/components/screens/thread-detail-screen", () => ({ ThreadDetailScreen: () => "公開スレッド" }));
vi.mock("@/components/screens/user-profile-screen", () => ({ UserProfileScreen: () => "プロフィール" }));
vi.mock("@/components/screens/login-screen", () => ({ LoginScreen: () => "フォーム" }));
vi.mock("@/components/screens/landing-screen", () => ({ LandingScreen: () => "ランディング" }));
vi.mock("@/components/screens/home-screen", () => ({ HomeScreen: () => null }));
vi.mock("@/components/screens/thread-create-screen", () => ({ ThreadCreateScreen: () => null }));
vi.mock("@/components/screens/settings-screen", () => ({ SettingsScreen: () => null }));
vi.mock("@/components/screens/auth-callback-screen", () => ({ AuthCallbackScreen: () => null }));

beforeEach(() => {
  Object.assign(state, {
    currentScreen: "",
    needsRetry: false,
    needsLogin: false,
    isLoading: false,
    isAuthenticated: false,
  });
});

const render = () => renderToStaticMarkup(createElement(Page));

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

it("案内帯は 1 つだけで、固定ヘッダのある詳細では上を空ける", () => {
  state.needsRetry = true;
  state.currentScreen = "thread-detail";
  const detail = render();
  expect(detail.match(/<aside/g)).toHaveLength(1);
  expect(detail).toContain("pt-16");
  state.currentScreen = "user-profile";
  expect(render()).not.toContain("pt-16");
});

it.each(["home", "thread-create", "settings", "auth-callback"])(
  "%s の通信断は全面の案内だけを出す",
  (screen) => {
    state.currentScreen = screen;
    state.needsRetry = true;
    const html = render();
    expect(html).toContain("もう一度試す");
    expect(html).not.toContain("フォーム");
    expect(html).not.toContain("<a ");
  },
);

it.each(["thread-create", "settings", "login"])("未認証・失効後の %s はログイン画面", (screen) => {
  state.currentScreen = screen;
  for (const needsLogin of [false, true]) {
    state.needsLogin = needsLogin;
    expect(render()).toContain("フォーム");
  }
});

it("失効後のホームはナビの無いランディング", () => {
  state.currentScreen = "home";
  state.needsLogin = true;
  expect(render()).toBe("<main>ランディング</main>");
});

it("認証の初期化中は読み込み表示だけを出す", () => {
  state.currentScreen = "settings";
  state.isLoading = true;
  const html = render();
  expect(html).toContain("読み込み中");
  expect(html).not.toContain("フォーム");
});
