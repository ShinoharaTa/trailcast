import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { AppHeader } from "./app-header";

const auth = vi.hoisted(() => ({ isAuthenticated: true, handle: "me.example" as string | null }));
vi.mock("@/lib/stores/auth-store", () => ({
  useAuthStore: (select: (s: typeof auth) => unknown) => select(auth),
}));

const noop = () => {};
const render = (props: Partial<React.ComponentProps<typeof AppHeader>> = {}) =>
  renderToStaticMarkup(
    createElement(AppHeader, { navigate: noop, back: noop, backPath: null, ...props }),
  );

beforeEach(() => {
  auth.isAuthenticated = true;
  auth.handle = "me.example";
});

it("戻り先があれば「戻る」と「ホームへ」を出し、どちらも別タブで開ける href を持つ", () => {
  const html = render({ backPath: "/alice.example" });
  expect(html).toMatch(/<a href="\/alice\.example" aria-label="戻る"/);
  expect(html).toMatch(/<a href="\/" aria-label="ホームへ"/);
});

it.each([null, "/"])("戻り先が %s なら「ホームへ」1 つにまとめる", (backPath) => {
  const html = render({ backPath });
  expect(html).not.toContain("戻る");
  expect(html.match(/aria-label="ホームへ"/g)).toHaveLength(1);
});

it("アカウント導線はログイン中だけ。handle が無い間はプロフィールを出さない", () => {
  expect(render()).toContain('href="/me.example"');
  auth.handle = null;
  expect(render()).not.toContain("プロフィール");
  expect(render()).toContain('href="/settings"');
  expect(render({ account: false })).not.toContain("設定");
  auth.isAuthenticated = false;
  expect(render()).not.toContain("設定");
});
