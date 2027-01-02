/**
 * 開いているシートの外へキーボード操作が抜けないようにする。React に依存しない。
 *
 * シートは body の直下に portal で出るので、一番上のシート以外の body の子を inert にする。
 * 入れ子のシートでは下のシートも inert になり、上が閉じると戻る。
 */

/** 開いているシート (開いた順) */
const openSheets: HTMLElement[] = [];
/** ここで inert にした要素。もとから inert のものは触らない */
const inerted = new Set<HTMLElement>();
// body の overflow は最初のシートが開く前の値を持ち、最後のシートが閉じたら戻す
// (入れ子のシートは閉じる順が前後しうるため)
let overflowBeforeSheets = "";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function syncBackground(body: HTMLElement): void {
  for (const el of inerted) el.inert = false;
  inerted.clear();
  // 親子のシートが同時に外れるときは、DOM から消えたものを一番上とみなさない
  const top = openSheets.filter((s) => s.isConnected).at(-1);
  if (!top) return;
  for (const el of Array.from(body.children) as HTMLElement[]) {
    if (el === top || el.inert) continue;
    el.inert = true;
    inerted.add(el);
  }
}

export interface SheetFocus {
  /** window の keydown (capture) で呼ぶ。一番上のシートだけが Tab と ESC を受ける */
  handleKey(e: KeyboardEvent): void;
  /** 閉じた・外れたときに呼ぶ */
  release(): void;
}

/**
 * シートを開いたときに呼ぶ。フォーカスをシートへ移し、閉じたら開いた部品へ戻す。
 * `trigger` は戻す先。省略時は開く直前にフォーカスのあった要素
 */
export function openSheetFocus(
  sheet: HTMLElement,
  options: { trigger?: HTMLElement | null; onEscape: () => void },
): SheetFocus {
  const doc = sheet.ownerDocument;
  const { body } = doc;
  const trigger = options.trigger ?? (doc.activeElement as HTMLElement | null);
  const path = doc.location.pathname;

  if (openSheets.length === 0) overflowBeforeSheets = body.style.overflow;
  openSheets.push(sheet);
  body.style.overflow = "hidden";
  syncBackground(body);
  // 最初の部品ではなくシート自体に置く。題が読み上げられ、開いた Enter の続きで閉じない
  if (!sheet.contains(doc.activeElement)) sheet.focus({ preventScroll: true });

  return {
    handleKey(e) {
      if (e.defaultPrevented || openSheets.at(-1) !== sheet) return;
      if (e.key === "Escape") {
        // 下の Modal の ESC (window の bubble) に届かせない
        e.preventDefault();
        e.stopPropagation();
        options.onEscape();
        return;
      }
      if (e.key !== "Tab") return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.getClientRects().length > 0,
      );
      const index = items.indexOf(doc.activeElement as HTMLElement);
      const inside = index >= 0 || (doc.activeElement !== sheet && sheet.contains(doc.activeElement));
      const atEdge = index === (e.shiftKey ? 0 : items.length - 1);
      // 途中の移動はブラウザに任せ、端とシートの外からだけ折り返す
      if (inside && !atEdge) return;
      e.preventDefault();
      (e.shiftKey ? items.at(-1) : items[0])?.focus();
    },

    release() {
      const i = openSheets.indexOf(sheet);
      if (i < 0) return;
      openSheets.splice(i, 1);
      if (openSheets.length === 0) body.style.overflow = overflowBeforeSheets;
      syncBackground(body);
      // シートから別の画面へ移ったとき、別の部品にフォーカスが移っているとき、
      // シートの代わりに開いたモーダルの背面になるときは戻さない
      const active = doc.activeElement;
      const lost = !active || active === body || sheet.contains(active);
      const modal = Array.from(doc.querySelectorAll('[aria-modal="true"]')).at(-1);
      const behind = modal !== undefined && !modal.contains(trigger);
      if (lost && !behind && trigger?.isConnected && doc.location.pathname === path) {
        trigger.focus({ preventScroll: true });
      }
    },
  };
}
