import { Agent } from "@atproto/api";
import {
  BrowserOAuthClient,
  type OAuthSession,
} from "@atproto/oauth-client-browser";
import {
  API_MOCK_ENABLED,
  MOCK_DID,
  createMockSessionManager,
  installApiMockFetch,
} from "@/lib/api-mock";
import {
  hasSdkEntryKey,
  isFromOtherTab,
  recordAuthEvent,
  watchResumeEvents,
} from "@/lib/auth-diagnostics";

// 旧 App Password セッションのキー。OAuth 移行時に強制ログアウトする目印。
const LEGACY_SESSION_KEY = "trailcast_session";

// OAuth 用 scope。`atproto` は必須、`transition:generic` は app.bsky.* /
// com.atproto.repo.* を含む既存 lexicon 操作を一括許可するための互換 scope。
const OAUTH_SCOPE = "atproto transition:generic";

const HANDLE_RESOLVER = "https://bsky.social";

let _client: BrowserOAuthClient | null = null;
let _session: OAuthSession | null = null;
let _agent: Agent | null = null;
type InitResult = { session: OAuthSession | null; state?: string | null };

let _initPromise: Promise<InitResult> | null = null;

/** コールバック処理中。SDK は新しいセッションの保存でも更新・削除の通知を出す */
let _inCallback = false;

/**
 * 旧来の App Password セッションが localStorage に残っていれば消す。
 * OAuth 移行時の取り残し対策。1 度だけ走れば十分なので副作用無しで呼んで OK。
 */
function clearLegacySession() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // quota / denied: silent
  }
}

/**
 * `localhost` で開いている場合は `127.0.0.1` に置き換えた URL へリダイレクトし、
 * true を返す (= 後続処理は中断)。それ以外は false。
 *
 * atproto OAuth の loopback client は redirect_uri に `127.0.0.1` または `[::1]`
 * しか許可しない (RFC 8252) ため、`localhost` で開かれている場合は早めに
 * IP origin へ揃えてしまう。WebCrypto も `localhost` を secure context として
 * 扱わないので、結果的にこの方が都合が良い。
 */
function maybeRedirectLocalhostToIp(): boolean {
  if (typeof window === "undefined") return false;
  if (window.location.hostname !== "localhost") return false;
  const url = new URL(window.location.href);
  url.hostname = "127.0.0.1";
  window.location.replace(url.toString());
  return true;
}

/**
 * 現在の origin から OAuth `client_id` を組み立てる。
 *
 * - 公開ドメイン (https://...) では `${origin}/client-metadata.json` を返す。
 *   実際の JSON は `scripts/prepare-client-metadata.mjs` がブランチに応じて
 *   `public/client-metadata.json` に書き出している。
 * - 127.0.0.1 / [::1] のローカル開発では loopback client モードを使い、特殊な
 *   `http://localhost?redirect_uri=...&scope=...` 形式の client_id を組み立てる
 *   (atproto OAuth 仕様。client metadata はサーバ側にハードコードされている)。
 */
function buildClientId(): string {
  if (typeof window === "undefined") {
    throw new Error("OAuth client requires browser context");
  }
  const origin = window.location.origin;
  const isLoopback =
    origin.startsWith("http://127.0.0.1") ||
    origin.startsWith("http://[::1]");
  if (isLoopback) {
    const redirect = `${origin}/auth/callback`;
    return `http://localhost?redirect_uri=${encodeURIComponent(
      redirect,
    )}&scope=${encodeURIComponent(OAUTH_SCOPE)}`;
  }
  return `${origin}/client-metadata.json`;
}

async function getOAuthClient(): Promise<BrowserOAuthClient | null> {
  if (_client) return _client;
  // localhost なら 127.0.0.1 に飛ばし、リダイレクト中なので OAuth 初期化はスキップ。
  if (maybeRedirectLocalhostToIp()) return null;
  clearLegacySession();
  watchResumeEvents();
  const entryKeyBefore = hasSdkEntryKey();
  try {
    _client = await BrowserOAuthClient.load({
      clientId: buildClientId(),
      handleResolver: HANDLE_RESOLVER,
      // 診断の記録だけに使う。引数の DID・トークンは記録に渡さない。
      // どちらも別タブで起きた分まで届くが、ログはタブ間で共有しているので、
      // 起きたタブだけが記録する。受信側も書くと二重に数え、同時の書き込みで
      // 起きた側の記録を上書きして消してしまう。
      onUpdate: () => {
        if (_inCallback || isFromOtherTab()) return;
        recordAuthEvent("refresh", "success");
      },
      onDelete: (_sub, cause) => {
        if (_inCallback || isFromOtherTab()) return;
        recordAuthEvent("delete", { error: cause });
      },
    });
  } catch (e) {
    recordAuthEvent("load", { error: e }, entryKeyBefore);
    throw e;
  }
  return _client;
}

/** URL が OAuth コールバックか。判定は SDK の init() と同じ */
function isCallbackUrl(client: BrowserOAuthClient): boolean {
  try {
    return Boolean(client.readCallbackParams() && client.findRedirectUrl());
  } catch {
    return false;
  }
}

/** client.init() を実行し、結果を診断ログに残す。戻り値と例外はそのまま通す */
async function initClient(client: BrowserOAuthClient) {
  const stage = isCallbackUrl(client) ? "callback" : "restore";
  // 復元に失敗すると SDK が入口キーを消すので、先に見ておく
  const entryKeyBefore = hasSdkEntryKey();
  _inCallback = stage === "callback";
  try {
    const result = await client.init();
    recordAuthEvent(
      stage,
      result?.session ? "success" : "no_session",
      entryKeyBefore,
    );
    return result;
  } catch (e) {
    recordAuthEvent(stage, { error: e }, entryKeyBefore);
    throw e;
  } finally {
    _inCallback = false;
  }
}

function attachSession(session: OAuthSession): void {
  _session = session;
  _agent = new Agent(session);
}

function detachSession(): void {
  _session = null;
  _agent = null;
}

/**
 * アプリ起動時に 1 度だけ呼ぶ初期化。
 *
 * - URL に OAuth コールバックパラメータが乗っていれば自動で取り込む
 *   (`/auth/callback?code=...&state=...` を踏んで戻ってきたケース)。
 * - それ以外は IndexedDB に保存済みのセッションを復元する。
 *
 * 多重呼び出しは 1 つの promise にまとめる (StrictMode で再マウントしても安全)。
 */
export async function initAuth(): Promise<{
  did: string;
  isCallback: boolean;
} | null> {
  // UI 確認用モック (NEXT_PUBLIC_API_MOCK=1 の dev 起動時のみ)。
  // OAuth を通さずログイン済み状態を再現する。詳細は api-mock.ts を参照。
  if (API_MOCK_ENABLED) {
    if (!_agent) {
      installApiMockFetch();
      _agent = new Agent(createMockSessionManager());
    }
    return { did: MOCK_DID, isCallback: false };
  }
  if (!_initPromise) {
    _initPromise = (async (): Promise<InitResult> => {
      const client = await getOAuthClient();
      // localhost → 127.0.0.1 へのリダイレクト中はここに来る。永久 pending で OK
      // (ページ自体が遷移するため上位の loading 表示はそのまま)。
      if (!client) return new Promise<InitResult>(() => {});
      const result = await initClient(client);
      if (result?.session) {
        attachSession(result.session);
        return { session: result.session, state: result.state };
      }
      return { session: null };
    })();
  }
  const result = await _initPromise;
  if (!result.session) return null;
  return {
    did: result.session.sub,
    // `state` が付いていれば「いま OAuth コールバックから戻ってきた」ことを示す。
    isCallback: result.state != null,
  };
}

/**
 * ハンドル / DID / PDS URL のいずれかを受け取り、認可サーバへリダイレクトする。
 * 戻り値の Promise は基本的に解決しない (リダイレクト発生のため)。
 * AbortSignal でキャンセルされた場合や、ユーザーがブラウザ戻るで離脱した場合に
 * reject する。
 */
export async function startSignIn(identifier: string): Promise<never> {
  const client = await getOAuthClient();
  if (!client) {
    // localhost → 127.0.0.1 へリダイレクト中。もうすぐページが遷移する。
    return new Promise<never>(() => {});
  }
  await client.signIn(identifier, {
    // CSRF + コールバック識別用に簡易 state。中身は今は使っていない。
    state: crypto.randomUUID(),
  });
  // signIn は通常リダイレクトで離脱するためここまで来ない。
  throw new Error("OAuth redirect did not occur");
}

/**
 * 現在のセッションをサーバ側で revoke し、ローカル状態もクリアする。
 */
export async function signOutCurrent(): Promise<void> {
  if (_session) {
    const entryKeyBefore = hasSdkEntryKey();
    try {
      await _session.signOut();
      recordAuthEvent("logout", "success", entryKeyBefore);
    } catch (e) {
      recordAuthEvent("logout", { error: e }, entryKeyBefore);
      console.warn("[auth] signOut failed", e);
    }
  }
  detachSession();
  clearLegacySession();
}

/**
 * 認証済みでない場合に投げる用の Agent ゲッター。
 * 既存コールサイトとの互換のため同期で返すが、initAuth() が完了している前提。
 */
export function getAgent(): Agent {
  if (!_agent) {
    throw new Error(
      "AT Protocol agent is not initialized. Did you call initAuth() first?",
    );
  }
  return _agent;
}

export function getOptionalAgent(): Agent | null {
  return _agent;
}

export function hasActiveSession(): boolean {
  return _agent !== null;
}

/**
 * ログイン中ユーザーの DID を返す。
 * Agent が未初期化なら例外。
 */
export function getMyDid(): string {
  const agent = getAgent();
  return agent.assertDid;
}
