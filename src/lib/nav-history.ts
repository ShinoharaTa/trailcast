/**
 * アプリ内の「戻る」が戻ってよい画面を追跡する。React に依存しない純粋なロジック。
 *
 * 戻り先は、この文書 (タブの 1 回の読み込み) で積んだ画面だけを信頼する。
 * 画面の並びはメモリに持ち、history.state には画面の id だけを入れる。再読み込み・新しいタブ・
 * 外部からの直リンクではメモリが空なので、残っている id は未知になり、戻り先なしになる。
 *
 * モーダルは history.state を引き継いでエントリを積む (modal-history-state) ので、
 * モーダルのエントリは開いた画面と同じ id を持つ。よって画面の数には入らない。
 */

import { hasModalMark, type HistoryLike } from "@/lib/modal-history-state";

export const NAV_STATE_KEY = "trailcastScreenId";

export interface NavHistoryLike extends HistoryLike {
  pushState(data: unknown, unused: string, url?: string): void;
  replaceState(data: unknown, unused: string, url?: string): void;
}

interface Screen {
  id: string;
  path: string;
  /** replace で置き換わった画面の id。同じ id の複製エントリが手前に残ることがある */
  replaced: string[];
}

export interface GoOptions {
  /** 今の画面を置き換える。戻り先は置き換えた画面のものを引き継ぐ */
  replace?: boolean;
  /** 遷移先を起点にする (ログイン・ログアウト・削除のあと)。それまでの画面へは戻さない */
  reset?: boolean;
}

export interface NavTracker {
  /** 今のエントリを起点にする */
  start(path: string): void;
  /** 別の画面へ遷移する。path は今と異なること */
  go(path: string, options?: GoOptions): void;
  /** popstate で呼ぶ。「戻る」の途中でさらに戻るときは true (画面はまだ変えない) */
  sync(path: string): boolean;
  /** 戻り先の画面のパス。確認できなければ null */
  parentPath(path: string): string | null;
  /** 1 画面戻る。戻り先を確認できなければ何もせず false */
  back(path: string): boolean;
  /** popstate が来ないまま時間が過ぎたとき、処理中を解く */
  cancelBack(): void;
}

let idSeq = 0;
/** 別の文書で振った id と重ならないよう、時刻と乱数を混ぜる */
function defaultNewId(): string {
  idSeq += 1;
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${idSeq}`;
}

/** history.state から画面の id を読む。無ければ null */
export function readScreenId(state: unknown): string | null {
  if (!state || typeof state !== "object") return null;
  const v = (state as Record<string, unknown>)[NAV_STATE_KEY];
  return typeof v === "string" ? v : null;
}

export function createNavTracker(
  history: NavHistoryLike,
  newId: () => string = defaultNewId,
): NavTracker {
  let screens: Screen[] = [];
  let index = -1;
  // back() で向かっている画面の位置。処理中でなければ null
  let goal: number | null = null;

  const setRoot = (id: string, path: string) => {
    screens = [{ id, path, replaced: [] }];
    index = 0;
    goal = null;
  };

  const start = (path: string) => {
    const id = newId();
    setRoot(id, path);
    // Next.js の管理キーとモーダルの印は残す
    const state = history.state;
    history.replaceState(
      { ...(state && typeof state === "object" ? state : {}), [NAV_STATE_KEY]: id },
      "",
    );
  };

  /** 今のエントリが、追跡している現在の画面と一致するか */
  const isTracked = () =>
    index >= 0 && readScreenId(history.state) === screens[index].id;

  /** 手前にある、今と違うパスの画面の位置。無ければ -1 */
  const parentIndex = (path: string): number => {
    if (!isTracked() || screens[index].path !== path) return -1;
    let i = index - 1;
    while (i >= 0 && screens[i].path === path) i -= 1;
    return i;
  };

  return {
    start,

    go(path, options = {}) {
      const tracked = isTracked();
      const id = newId();
      const state = { [NAV_STATE_KEY]: id };
      // モーダルを開いたまま遷移するときは、そのエントリを遷移先で置き換える
      // (戻ったときにモーダルのエントリで 1 回空振りしないように)。戻り先は開いた画面
      if (options.replace || hasModalMark(history.state)) {
        history.replaceState(state, "", path);
      } else {
        history.pushState(state, "", path);
      }
      goal = null;
      if (!tracked || options.reset) {
        setRoot(id, path);
        return;
      }
      if (options.replace) {
        const old = screens[index];
        screens[index] = { id, path, replaced: [...old.replaced, old.id] };
        return;
      }
      screens = [...screens.slice(0, index + 1), { id, path, replaced: [] }];
      index += 1;
    },

    sync(path) {
      const id = readScreenId(history.state);
      const found = screens.findIndex((s) => s.id === id && s.path === path);
      if (found >= 0) {
        index = found;
      } else {
        // 置き換えた画面の複製に着いたときは、戻る途中なら通り過ぎる
        const leftover =
          id !== null && goal !== null
            ? screens.findIndex((s) => s.replaced.includes(id))
            : -1;
        if (goal === null || leftover <= goal) {
          start(path);
          return false;
        }
        index = leftover;
      }
      if (goal !== null && index > goal) {
        // 「進む」で着いたモーダルのエントリなど、同じ画面の複製だった
        history.back();
        return true;
      }
      goal = null;
      return false;
    },

    parentPath(path) {
      const i = parentIndex(path);
      return i < 0 ? null : screens[i].path;
    },

    back(path) {
      if (goal !== null) return true;
      if (hasModalMark(history.state)) {
        // 閉じる・閉じないの判断はモーダルに任せる
        history.back();
        return true;
      }
      const i = parentIndex(path);
      if (i < 0) return false;
      goal = i;
      history.back();
      return true;
    },

    cancelBack() {
      goal = null;
    },
  };
}
