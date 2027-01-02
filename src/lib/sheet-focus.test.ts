import { beforeEach, describe, expect, it, vi } from "vitest";
import { openSheetFocus } from "@/lib/sheet-focus";

/** jsdom を使わないので、フォーカスと inert に関わる部分だけを真似た要素 */
class El {
  inert = false;
  isConnected = true;
  children: El[] = [];
  style = { overflow: "auto" };
  constructor(
    readonly ownerDocument: Doc,
    readonly name: string,
    readonly parent: El | null = null,
  ) {
    parent?.children.push(this);
  }
  contains(el: El | null): boolean {
    return el === this || this.children.some((c) => c.contains(el));
  }
  querySelectorAll() {
    return this.children;
  }
  getClientRects() {
    return [{}];
  }
  /** ブラウザと同じく、inert の中と DOM から外れた要素はフォーカスを受けない */
  blocked(): boolean {
    return this.inert || !this.isConnected || (this.parent?.blocked() ?? false);
  }
  focus() {
    if (!this.blocked()) this.ownerDocument.activeElement = this;
  }
  remove() {
    this.isConnected = false;
    for (const c of this.children) c.isConnected = false;
    const siblings = this.parent!.children;
    siblings.splice(siblings.indexOf(this), 1);
    if (this.contains(this.ownerDocument.activeElement)) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }
}
class Doc {
  location = { pathname: "/settings" };
  body: El = new El(this, "body");
  activeElement: El = this.body;
  /** 開いているモーダルとシート (下から順) */
  modals: El[] = [];
  querySelectorAll() {
    return this.modals.filter((m) => m.isConnected);
  }
}

let doc: Doc;
let app: El;
let trigger: El;

function open(opts: { trigger?: El; items?: string[] } = {}) {
  const sheet = new El(doc, "sheet", doc.body);
  doc.modals.push(sheet);
  const items = (opts.items ?? ["閉じる", "プロフィール", "設定"]).map(
    (n) => new El(doc, n, sheet),
  );
  const onEscape = vi.fn();
  const focus = openSheetFocus(sheet as unknown as HTMLElement, {
    trigger: opts.trigger as unknown as HTMLElement | undefined,
    onEscape,
  });
  const key = (k: string, shiftKey = false) => {
    const e = {
      key: k,
      shiftKey,
      defaultPrevented: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    };
    focus.handleKey(e as unknown as KeyboardEvent);
    return e;
  };
  /** React と同じく、DOM から外れたあとに release する */
  const close = () => {
    sheet.remove();
    focus.release();
  };
  return { sheet, items, onEscape, focus, key, close };
}

beforeEach(() => {
  doc = new Doc();
  app = new El(doc, "app", doc.body);
  trigger = new El(doc, "自分", app);
  trigger.focus();
});

describe("シートのフォーカス", () => {
  it("開くとフォーカスがシートに移り、背面は inert になる", () => {
    const s = open();
    expect(doc.activeElement).toBe(s.sheet);
    expect(app.inert).toBe(true);
    expect(s.sheet.inert).toBe(false);
    expect(doc.body.style.overflow).toBe("hidden");
    s.close();
    expect(app.inert).toBe(false);
    expect(doc.body.style.overflow).toBe("auto");
  });

  it("Tab / Shift+Tab はシートの端で折り返し、途中はブラウザに任せる", () => {
    const s = open();
    const [first, middle, last] = s.items;
    s.key("Tab");
    expect(doc.activeElement).toBe(first);
    expect(s.key("Tab").preventDefault).not.toHaveBeenCalled();
    middle.focus();
    expect(s.key("Tab", true).preventDefault).not.toHaveBeenCalled();
    last.focus();
    expect(s.key("Tab").preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(first);
    s.key("Tab", true);
    expect(doc.activeElement).toBe(last);
    s.sheet.focus();
    s.key("Tab", true);
    expect(doc.activeElement).toBe(last);
    // 何かの理由で外へ出ていても中へ戻す
    doc.activeElement = doc.body;
    s.key("Tab");
    expect(doc.activeElement).toBe(first);
    s.close();
  });

  it("押せる部品が無くても Tab で外へ出ない", () => {
    const s = open({ items: [] });
    expect(s.key("Tab").preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(s.sheet);
    s.close();
  });

  it("ESC は下へ伝えず閉じ、閉じたら開いた部品へ戻す", () => {
    const s = open();
    const e = s.key("Escape");
    expect(e.stopPropagation).toHaveBeenCalled();
    expect(s.onEscape).toHaveBeenCalledOnce();
    s.close();
    expect(doc.activeElement).toBe(trigger);
  });

  it("開いた部品にフォーカスが無いブラウザでも、trigger があれば戻す", () => {
    doc.activeElement = doc.body;
    open({ trigger }).close();
    expect(doc.activeElement).toBe(trigger);
  });

  it("別の画面へ移った・別の部品に移ったときは戻さない", () => {
    const moved = open();
    doc.location.pathname = "/me.example";
    moved.close();
    expect(doc.activeElement).toBe(doc.body);

    trigger.focus();
    const s = open();
    s.sheet.remove();
    const other = new El(doc, "other", doc.body);
    other.focus();
    s.focus.release();
    expect(doc.activeElement).toBe(other);
  });

  it("シートの代わりにモーダルが開いたら、その背面へは戻さない", () => {
    const s = open();
    doc.modals.push(new El(doc, "modal", app));
    s.close();
    expect(doc.activeElement).toBe(doc.body);
  });

  it("もとから inert の要素はそのまま残す", () => {
    const hidden = new El(doc, "hidden", doc.body);
    hidden.inert = true;
    open().close();
    expect(hidden.inert).toBe(true);
    expect(app.inert).toBe(false);
  });
});

describe("入れ子のシート", () => {
  it("上だけが操作を受け、閉じると下のシートの部品へ戻る", () => {
    const lower = open();
    lower.items[1].focus();
    const upper = open();
    expect([app.inert, lower.sheet.inert, upper.sheet.inert]).toEqual([true, true, false]);
    lower.key("Escape");
    expect(lower.onEscape).not.toHaveBeenCalled();
    upper.close();
    expect([app.inert, lower.sheet.inert]).toEqual([true, false]);
    expect(doc.activeElement).toBe(lower.items[1]);
    lower.close();
    expect(app.inert).toBe(false);
    expect(doc.activeElement).toBe(trigger);
  });

  it.each(["親が先", "子が先"])("同時に外れても inert を残さない (%s)", (order) => {
    const lower = open();
    lower.items[1].focus();
    const upper = open();
    lower.sheet.remove();
    upper.sheet.remove();
    const both = order === "親が先" ? [lower, upper] : [upper, lower];
    for (const s of both) s.focus.release();
    expect(app.inert).toBe(false);
    expect(doc.body.style.overflow).toBe("auto");
    expect(doc.activeElement).toBe(trigger);
  });
});
