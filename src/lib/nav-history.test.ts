import { beforeEach, describe, expect, it } from "vitest";
import { canonicalPathname } from "@/lib/app-routes";
import { FakeHistory } from "@/lib/fake-history.test-util";
import {
  createModalHistoryController,
  hasModalMark,
  stripStaleModalMark,
} from "@/lib/modal-history-state";
import { createNavTracker, readScreenId, type GoOptions } from "@/lib/nav-history";

const PROFILE = "/alice.example";
const DETAIL = "/did%3Aplc%3Aabc/rkey1";

/** use-navigation を React 抜きで真似る。shown は表示中の画面 */
function setup(urls: string[]) {
  const h = new FakeHistory(urls);
  const open = new Map<string, string>();
  let seq = 0;
  const newId = () => `s${++seq}`;
  const app = { shown: "", renders: 0 };
  let tracker = createNavTracker(h, newId);
  const load = () => {
    tracker = createNavTracker(h, newId);
    app.shown = h.url;
    tracker.start(h.url);
  };
  load();
  h.listeners.push(() => {
    stripStaleModalMark(h, open);
    if (tracker.sync(h.url)) return;
    if (h.url === app.shown) return;
    app.shown = h.url;
    app.renders += 1;
  });
  const nav = {
    h,
    app,
    reload: load,
    go(path: string, o?: GoOptions) {
      if (path !== app.shown) tracker.go(path, o);
      app.shown = path;
    },
    parent: () => tracker.parentPath(app.shown),
    /** ヘッダの「戻る」。戻り先が無ければホームへ replace */
    press() {
      if (!tracker.back(app.shown)) nav.go("/", { replace: true });
    },
    back() {
      nav.press();
      h.flush();
    },
    device(dir: "back" | "forward") {
      h[dir]();
      h.flush();
    },
    cancel: () => tracker.cancelBack(),
    modal() {
      const ctrl = createModalHistoryController(h, { open, newId: () => `m${++seq}` });
      const m = {
        kind: null as string | null,
        refuse: false,
        show(k: string | null) {
          m.kind = k;
          ctrl.sync(k);
        },
        close() {
          ctrl.dismiss(() => m.show(null));
          h.flush();
        },
        unmount() {
          h.listeners = h.listeners.filter((l) => l !== onPop);
          ctrl.dispose();
        },
      };
      const onPop = () =>
        ctrl.handlePop(m.kind, () => {
          if (m.refuse) return false;
          m.show(null);
        });
      h.listeners.push(onPop);
      return m;
    },
  };
  return nav;
}

describe("画面の戻る", () => {
  let n: ReturnType<typeof setup>;
  beforeEach(() => {
    n = setup(["https://external.example/", "/"]);
  });

  it("プロフィール → 詳細 → 戻るで同じプロフィールへ", () => {
    n.go(PROFILE);
    n.go(DETAIL);
    expect(n.parent()).toBe(PROFILE);
    n.back();
    expect(n.app.shown).toBe(PROFILE);
    expect(n.parent()).toBe("/");
    n.back();
    expect(n.app.shown).toBe("/");
    expect(n.parent()).toBeNull();
  });

  it("新規作成 → 作成成功 (replace) → 戻るで /new を飛ばす", () => {
    n.go("/new");
    n.go(DETAIL, { replace: true });
    expect(n.parent()).toBe("/");
    n.back();
    expect(n.app.shown).toBe("/");
    expect(n.h.entries.map((e) => e.url)).toEqual(["https://external.example/", "/", DETAIL]);
  });

  it("同じパスへの遷移では増えない", () => {
    n.go(PROFILE);
    n.go(PROFILE);
    expect(n.h.entries).toHaveLength(3);
    expect(n.parent()).toBe("/");
  });

  it("端末の戻る・進むに追従し、戻ったあとの遷移は進む側を捨てる", () => {
    n.go(PROFILE);
    n.go(DETAIL);
    n.device("back");
    n.device("back");
    expect(n.parent()).toBeNull();
    n.device("forward");
    n.device("forward");
    expect(n.app.shown).toBe(DETAIL);
    expect(n.parent()).toBe(PROFILE);

    n.device("back");
    n.go("/settings");
    expect(n.parent()).toBe(PROFILE);
    n.device("forward");
    expect(n.app.shown).toBe("/settings");
    n.back();
    expect(n.app.shown).toBe(PROFILE);
  });

  it("連打しても 1 画面だけ戻る", () => {
    n.go(PROFILE);
    n.go(DETAIL);
    n.press();
    n.press();
    n.press();
    n.h.flush();
    expect(n.app.shown).toBe(PROFILE);
    n.back();
    expect(n.app.shown).toBe("/");
  });

  it("popstate が来ないときは cancelBack で押せる状態に戻る", () => {
    n.go(PROFILE);
    n.h.back = () => {};
    n.press();
    n.cancel();
    let called = 0;
    n.h.back = () => void (called += 1);
    n.press();
    expect(called).toBe(1);
  });

  it.each([
    ["削除・OAuth", { replace: true, reset: true }],
    ["ログアウト", { reset: true }],
  ])("%s のあとは起点になり、それまでの画面へ戻さない", (_, options) => {
    n.go(PROFILE);
    n.go("/settings");
    n.go("/", options);
    expect(n.parent()).toBeNull();
    n.go(DETAIL);
    expect(n.parent()).toBe("/");
    n.back();
    expect(n.parent()).toBeNull();
    // 起点より前へ端末の戻るで出ても、そこが新しい起点になる
    n.device("back");
    expect(n.parent()).toBeNull();
  });
});

describe("戻り先を確認できないとき", () => {
  it("直リンク・新しいタブは外部へ出ずホームへ replace", () => {
    const n = setup(["https://external.example/", DETAIL]);
    expect(n.parent()).toBeNull();
    n.back();
    expect(n.app.shown).toBe("/");
    expect(n.h.entries.map((e) => e.url)).toEqual(["https://external.example/", "/"]);
  });

  it("再読み込みのあとは、残っている id を信頼しない", () => {
    const n = setup(["/"]);
    n.go(PROFILE);
    n.go(DETAIL);
    n.reload();
    expect(n.parent()).toBeNull();
    // 再読み込み前のエントリへ端末の戻るで着いても同じ
    n.device("back");
    expect(n.app.shown).toBe(PROFILE);
    expect(n.parent()).toBeNull();
    n.go("/settings");
    expect(n.parent()).toBe(PROFILE);
  });

  it("他の処理が state を消したら信頼しない", () => {
    const n = setup(["/"]);
    n.go(PROFILE);
    n.h.replaceState(null, "");
    expect(n.parent()).toBeNull();
    n.go(DETAIL);
    expect(n.parent()).toBeNull();
    n.back();
    expect(n.app.shown).toBe("/");
  });

  it("起点の id を足すとき、Next.js とモーダルの既存キーを残す", () => {
    const h = new FakeHistory(["/"]);
    h.replaceState({ __NA: true, tree: [1], modal: "share", modalIds: ["a"] }, "");
    createNavTracker(h, () => "x").start("/");
    expect(h.state).toMatchObject({ __NA: true, tree: [1], modal: "share", modalIds: ["a"] });
    expect(readScreenId(h.state)).toBe("x");
  });
});

describe("モーダルとの組み合わせ", () => {
  it("端末の戻る 1 回でモーダルだけ閉じ、画面の戻り先は変わらない", () => {
    const n = setup(["/"]);
    n.go(PROFILE);
    n.go(DETAIL);
    const m = n.modal();
    m.show("share");
    expect(n.parent()).toBe(PROFILE);
    n.device("back");
    expect(m.kind).toBeNull();
    expect(n.app.shown).toBe(DETAIL);
    n.back();
    expect(n.app.shown).toBe(PROFILE);
  });

  it("閉じたモーダルのエントリへ進んだあとの「戻る」は空振りしない", () => {
    const n = setup(["/"]);
    n.go(PROFILE);
    n.go(DETAIL);
    const m = n.modal();
    m.show("share");
    m.close();
    n.device("forward");
    expect(hasModalMark(n.h.state)).toBe(false);
    expect(n.parent()).toBe(PROFILE);
    n.back();
    expect(n.app.shown).toBe(PROFILE);
    expect(n.app.renders).toBe(1);
  });

  it("モーダルから遷移すると、戻り先はモーダルを開いた画面", () => {
    const n = setup(["/"]);
    n.go(DETAIL);
    const m = n.modal();
    m.show("account");
    n.go("/settings");
    m.unmount();
    expect(n.h.entries.map((e) => e.url)).toEqual(["/", DETAIL, "/settings"]);
    expect(n.parent()).toBe(DETAIL);
    n.back();
    expect(n.app.shown).toBe(DETAIL);
    expect(hasModalMark(n.h.state)).toBe(false);
  });

  it("重ねたモーダルから遷移しても、1 回でその前の画面へ戻れる", () => {
    const n = setup(["/"]);
    n.go(DETAIL);
    const outer = n.modal();
    const inner = n.modal();
    outer.show("checkpoint-post");
    inner.show("option-picker");
    n.go("/settings");
    inner.unmount();
    outer.unmount();
    n.back();
    expect(n.app.shown).toBe(DETAIL);
    expect(n.parent()).toBe("/");
    n.back();
    expect(n.app.shown).toBe("/");
  });

  it("未保存の確認で閉じないモーダルは、戻るを押しても画面を変えない", () => {
    const n = setup(["/"]);
    n.go(DETAIL);
    const m = n.modal();
    m.show("thread-edit");
    m.refuse = true;
    n.device("back");
    n.back();
    expect(m.kind).toBe("thread-edit");
    expect(n.app.shown).toBe(DETAIL);
    m.refuse = false;
    n.device("back");
    expect(m.kind).toBeNull();
    expect(n.parent()).toBe("/");
  });

  it("作成画面の複製が残っていても、作成後の戻るは /new に着かない", () => {
    const n = setup(["/"]);
    n.go("/new");
    const m = n.modal();
    m.show("option-picker");
    m.close();
    n.device("forward");
    n.go(DETAIL, { replace: true });
    m.unmount();
    expect(n.h.entries.map((e) => e.url)).toEqual(["/", "/new", DETAIL]);
    n.back();
    expect(n.app.shown).toBe("/");
    expect(n.app.renders).toBe(1);
  });
});

it("canonicalPathname は書き方の違う同じ画面をそろえる", () => {
  expect(canonicalPathname("/did:plc:abc/rkey1")).toBe(DETAIL);
  expect(canonicalPathname(DETAIL)).toBe(DETAIL);
  expect(canonicalPathname("/settings/")).toBe("/settings");
  expect(canonicalPathname("")).toBe("/");
});
