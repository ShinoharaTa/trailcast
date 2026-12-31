import { create } from "zustand";
import {
  getAgent,
  initAuth,
  onSessionLost,
  signOutCurrent,
  startSignIn,
} from "@/lib/atp-agent";

interface AuthState {
  did: string | null;
  handle: string | null;
  isAuthenticated: boolean;
  needsRetry: boolean;
  needsLogin: boolean;
  /** アプリ起動直後の OAuth init / セッション復元中フラグ */
  isLoading: boolean;
  /** signIn ボタン押下後、認可サーバへのリダイレクト発火直前まで true */
  isLoggingIn: boolean;
  error: string | null;

  /** ハンドル / DID / PDS URL を渡して認可サーバへリダイレクト */
  login: (identifier: string) => Promise<void>;
  /** ページロード毎に呼ぶ。OAuth callback の取り込みも兼ねる */
  restore: () => Promise<void>;
  /** サーバ側で revoke + ローカル状態クリア */
  logout: () => Promise<void>;
  clearError: () => void;
}

/** OAuth セッションの subject (DID) からハンドルを取りに行く */
async function fetchHandleForCurrentSession(did: string): Promise<string> {
  try {
    const agent = getAgent();
    const profile = await agent.app.bsky.actor.getProfile({ actor: did });
    return profile.data.handle;
  } catch {
    // ハンドル解決失敗時は DID をそのまま表示用フォールバックにする
    return did;
  }
}

const signedOut = {
  did: null,
  handle: null,
  isAuthenticated: false,
  isLoading: false,
  isLoggingIn: false,
  needsRetry: false,
  needsLogin: false,
  error: null,
};

// 削除やログアウト後に遅れて返ったプロフィールで認証状態を戻さない。
let revision = 0;

export const useAuthStore = create<AuthState>((set, get) => ({
  ...signedOut,
  isLoading: true,

  login: async (identifier) => {
    const trimmed = identifier.trim();
    if (!trimmed) return;
    set({ isLoggingIn: true, error: null });
    try {
      // 通常はリダイレクトで離脱するため戻ってこない
      await startSignIn(trimmed);
    } catch (e) {
      const msg =
        e instanceof Error ? e.message : "ログインに失敗しました";
      set({ isLoggingIn: false, error: msg });
      throw e;
    }
  },

  restore: async () => {
    const attempt = ++revision;
    set({ ...signedOut, isLoading: true, needsRetry: get().needsRetry });
    try {
      const info = await initAuth();
      if (revision !== attempt) return;
      if (!info) {
        set(signedOut);
        return;
      }
      const handle = await fetchHandleForCurrentSession(info.did);
      if (revision !== attempt) return;
      set({ needsRetry: false, did: info.did, handle, isAuthenticated: true, isLoading: false });
    } catch {
      if (revision === attempt) set({ ...signedOut, needsRetry: true });
    }
  },

  logout: async () => {
    revision++;
    set(signedOut);
    await signOutCurrent();
  },

  clearError: () => set({ error: null }),
}));

onSessionLost(() => {
  revision++;
  useAuthStore.setState({ ...signedOut, needsLogin: true });
});

export function watchAuthReconnect() {
  const retry = () => {
    const state = useAuthStore.getState();
    if (state.needsRetry && !state.isLoading) void state.restore();
  };
  window.addEventListener("online", retry);
  return () => window.removeEventListener("online", retry);
}
