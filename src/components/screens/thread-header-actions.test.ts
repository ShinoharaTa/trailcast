import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { BottomSheetProps } from "@/components/ui/bottom-sheet";
import { ThreadHeaderActions } from "./thread-header-actions";

const sheet = vi.hoisted(() => vi.fn<(props: BottomSheetProps) => null>(() => null));
vi.mock("@/components/ui/bottom-sheet", () => ({ BottomSheet: sheet }));

type Props = ComponentProps<typeof ThreadHeaderActions>;
const noop = () => {};
function render(viewer: Props["viewer"], props: Partial<Props> = {}) {
  return renderToStaticMarkup(createElement(ThreadHeaderActions, {
    viewer, progress: 0, bookmarkRkey: null, bookmarkBusy: false,
    onBookmark: noop, onShare: noop, onLogin: noop, onEdit: noop, ...props,
  }));
}

it("本人は共有と編集、未認証は共有とログインを表示する", () => {
  expect(render("owner")).toMatch(/>共有<.*>編集</);
  expect(render("owner")).not.toMatch(/保存|ログイン/);
  expect(render("guest")).toMatch(/>共有<.*>ログイン</);
  expect(render("guest")).not.toMatch(/保存|編集/);
});

it("復元失敗時は案内帯のログインを重複させず、共有だけを残す", () => {
  const html = render("recovering");
  expect(html).toContain(">共有<");
  expect(html).not.toMatch(/ログイン|編集|保存|操作/);
});

it.each([null, "saved"])("星の押下状態と幅別のラベルを出す (%s)", (bookmarkRkey) => {
  const html = render("other", { bookmarkRkey });
  expect(html).toContain('aria-label="ブックマークに保存"');
  expect(html).toContain(`aria-pressed="${Boolean(bookmarkRkey)}"`);
  expect(html).toContain('@min-[40rem]:hidden">保存');
  expect(html).toContain('@min-[40rem]:inline">ブックマーク');
  expect(html).not.toMatch(/ disabled=|編集|ログイン/);
});

it("保存状態の取得前と更新中は星を押せない", () => {
  expect(render("other", { bookmarkRkey: undefined })).toContain('disabled=""');
  expect(render("other", { bookmarkBusy: true })).toContain('disabled=""');
});

it("文字拡大で幅が足りないときの操作シートにも保存状態と共有を渡す", () => {
  const html = render("other", { bookmarkRkey: "saved" });
  expect(html).toContain('@min-[19rem]:hidden');
  expect(html).toContain('aria-haspopup="dialog"');
  const [props] = sheet.mock.lastCall!;
  expect(props.title).toBe("操作");
  expect(props.triggerRef).toBeDefined();
  expect(renderToStaticMarkup(props.children)).toMatch(/aria-pressed="true".*>保存<.*>共有</);
});
