import { Agent } from "@atproto/api";
import {
  BrowserOAuthClient,
  isExpectedSessionError,
  type OAuthSession,
} from "@atproto/oauth-client-browser";
import {
  API_MOCK_ENABLED,
  MOCK_DID,
  createMockSessionManager,
  installApiMockFetch,
} from "@/lib/api-mock";
import {
  SDK_ENTRY_KEY,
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
type InitResult = { did: string; isCallback: boolean } | null;
let _initPromise: Promise<InitResult> | null = null;
let _inCallback = false;
let callbackHandled = false;
let generation = 0;
let restoringDid: string | null = null;

const LAST_DID = "trailcast:last-did";
const lost = new EventTarget();

export function onSessionLost(listener: () => void) {
  lost.addEventListener("lost", listener);
  return () => lost.removeEventListener("lost", listener);
}

function readDid(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(did: string) {
  try {
    window.localStorage.setItem(LAST_DID, did);
  } catch {
    // 保存できない場合も、検証済みのセッションはこのタブで使える。
  }
}

function forget(did: string | null) {
  for (const key of [SDK_ENTRY_KEY, LAST_DID]) {
    try {
      if (did && readDid(key) === did) window.localStorage.removeItem(key);
    } catch {
      // ストレージが使えなくてもメモリ上の認証は解除する。
    }
  }
}

function invalidate() {
  generation++;
  detachSession();
  lost.dispatchEvent(new Event("lost"));
}

function sessionDeleted(sub: string) {
  const current = _session?.sub ?? restoringDid ?? readDid(LAST_DID);
  forget(sub);
  if (current === sub) invalidate();
}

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
  const query = new URLSearchParams(window.location.search);
  try {
    _client = await BrowserOAuthClient.load({
      clientId: buildClientId(),
      handleResolver: HANDLE_RESOLVER,
      // 通常は fragment。旧 query コールバックも SDK に URL から除去させる。
      responseMode: query.has("state") && (query.has("code") || query.has("error"))
        ? "query"
        : "fragment",
      // SessionGetter はデータ破損を示すそのままの TypeError を削除対象にする。
      // fetch 由来のものは issuer 解決を含む全経路で区別する。
      fetch: async (input, init) => {
        try {
          const response = await fetch(input, init);
          if (!response.body) return response;
          // ヘッダー受信後の切断も SDK が JSON を読む前に捕捉する。
          const body = await response.arrayBuffer();
          return new Response(body, response);
        } catch (cause) {
          if (cause instanceof TypeError) throw new Error("OAuth network failure", { cause });
          throw cause;
        }
      },
      onSessionUpdated: () => {
        if (!_inCallback && !isFromOtherTab()) recordAuthEvent("refresh", "success");
      },
      onSessionDeleted: (sub, cause) => {
        const remote = isFromOtherTab();
        if (_inCallback && !remote) return;
        if (!remote) recordAuthEvent("delete", { error: cause });
        sessionDeleted(sub);
      },
    });
    window.addEventListener("storage", (event) => {
      const current = _session?.sub ?? restoringDid;
      if (current && (event.key === LAST_DID || event.key === null) &&
          readDid(LAST_DID) !== current) invalidate();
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

async function initialize(): Promise<InitResult> {
  const started = generation;
  const client = await getOAuthClient().catch((error) => {
    // 未ログインの閲覧者は metadata を取得できなくても公開ページを読める。
    if (readDid(LAST_DID) || hasSdkEntryKey() ||
        window.location.pathname === "/auth/callback") throw error;
    return undefined;
  });
  if (client === undefined) return null;
  if (!client) return new Promise<never>(() => {});
  if (started !== generation) return null;

  const callback = !callbackHandled && isCallbackUrl(client);
  const stage = callback ? "callback" : "restore";
  const entryKeyBefore = hasSdkEntryKey();
  const last = readDid(LAST_DID);
  const candidate = last ?? readDid(SDK_ENTRY_KEY);
  if (callback) {
    callbackHandled = true;
    forget(candidate);
  } else {
    restoringDid = candidate;
    // 初回移行中に initRestore が入口キーを消しても再試行できるようにする。
    if (!last && candidate) remember(candidate);
  }
  const expected = readDid(LAST_DID);
  _inCallback = callback;
  try {
    const result = callback
      ? await client.initCallback()
      : last
        ? { session: await client.restore(last) }
        : callbackHandled
          ? await client.initRestore()
          : await client.init();
    const session = result?.session;
    recordAuthEvent(stage, session ? "success" : "no_session", entryKeyBefore);
    if (started !== generation || readDid(LAST_DID) !== expected) {
      // SDK が遅れて書き戻した旧アカウントの入口を残さない。
      if (session && readDid(LAST_DID) !== session.sub) forget(session.sub);
      return null;
    }
    if (!session) {
      forget(candidate);
      return null;
    }
    attachSession(session);
    remember(session.sub);
    return { did: session.sub, isCallback: callback };
  } catch (e) {
    recordAuthEvent(stage, { error: e }, entryKeyBefore);
    if (started !== generation) return null;
    if (callback || isExpectedSessionError(e)) {
      forget(candidate);
      invalidate();
      return null;
    }
    throw e;
  } finally {
    _inCallback = false;
    restoringDid = null;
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
export async function initAuth(): Promise<InitResult> {
  // UI 確認用モック (NEXT_PUBLIC_API_MOCK=1 の dev 起動時のみ)。
  // OAuth を通さずログイン済み状態を再現する。詳細は api-mock.ts を参照。
  if (API_MOCK_ENABLED) {
    if (!_agent) {
      installApiMockFetch();
      _agent = new Agent(createMockSessionManager());
    }
    return { did: MOCK_DID, isCallback: false };
  }
  if (_session) return { did: _session.sub, isCallback: false };
  _initPromise ??= initialize().finally(() => {
    _initPromise = null;
  });
  return _initPromise;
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
  forget(_session?.sub ?? readDid(LAST_DID) ?? readDid(SDK_ENTRY_KEY));
  generation++;
  detachSession();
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
  const session = _session;
  const entryKeyBefore = hasSdkEntryKey();
  generation++;
  detachSession();
  if (session) {
    forget(session.sub);
  } else {
    // 復元を中止した場合は、移行途中で異なる DID が残っていても両方消す。
    forget(readDid(SDK_ENTRY_KEY));
    forget(readDid(LAST_DID));
  }
  if (session) {
    try {
      await session.signOut();
      recordAuthEvent("logout", "success", entryKeyBefore);
    } catch (e) {
      recordAuthEvent("logout", { error: e }, entryKeyBefore);
    }
  }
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
