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
    viewer, modalOpen: false, progress: 0, bookmarkRkey: null, bookmarkBusy: false,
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
  expect(renderToStaticMarkup(props.children)).toMatch(/aria-pressed="true".*>ブックマーク<.*>共有</);
});

// SSR では effect が動かないため、シートからモーダルへ移る間だけ
// 同じ ref と開閉状態を引き継ぎ、描画後の処理をテスト側で実行する。
const hooks = vi.hoisted(() => ({
  state: vi.fn(() => [false, () => {}] as unknown[]),
  ref: vi.fn((initial: unknown) => ({ current: initial })),
  effect: vi.fn(),
  history: vi.fn(() => (close: () => void) => close()),
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: hooks.state,
  useRef: hooks.ref,
  useEffect: hooks.effect,
}));
vi.mock("@/lib/use-modal-history", () => ({ useModalHistory: hooks.history }));

function openSheet() {
  let open = true;
  const focus = vi.fn();
  const trigger = { current: { focus } };
  const pending = { current: false };
  hooks.state.mockImplementation(() => [open, (value: boolean) => { open = value; }]);
  hooks.ref.mockImplementation((initial) => initial === null ? trigger : pending);
  return focus;
}

it("シートから共有を開くと、モーダルを閉じた後にだけ操作へ戻す", () => {
  const focus = openSheet();
  const onShare = vi.fn();
  render("owner", { onShare });
  const [props] = sheet.mock.lastCall!;
  const buttons = (props.children as React.ReactElement<{ children: React.ReactElement<{ onClick: () => void; children: string }>[] }>).props.children;
  const share = buttons.find((button) => button?.props?.children === "共有");
  share!.props.onClick();
  expect(onShare).toHaveBeenCalledOnce();
  render("owner", { modalOpen: true });
  hooks.effect.mock.lastCall![0]();
  expect(focus).not.toHaveBeenCalled();
  render("owner");
  hooks.effect.mock.lastCall![0]();
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it("操作中に失効したら履歴を解除し、認証復帰後も閉じたままにする", () => {
  openSheet();
  render("other");
  expect(hooks.history).toHaveBeenLastCalledWith("thread-actions", expect.any(Function));
  render("recovering");
  expect(hooks.history).toHaveBeenLastCalledWith(null, expect.any(Function));
  render("other");
  expect(sheet.mock.lastCall![0].open).toBe(false);
});
