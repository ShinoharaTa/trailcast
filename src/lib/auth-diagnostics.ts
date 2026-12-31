import {
  FetchRequestError,
  FetchResponseError,
  OAuthCallbackError,
  OAuthResponseError,
  TokenInvalidError,
  TokenRefreshError,
  TokenRevokedError,
} from "@atproto/oauth-client-browser";

/**
 * 再ログインの原因を切り分けるための、端末内だけの診断ログ。
 *
 * 保存するのは時刻・真偽値・件数と、下の定数に列挙した値だけ。DID・ハンドル・URL・
 * code / state・鍵・トークン・例外のメッセージは、分類の判定に使うことはあっても保存しない。
 * 記録の失敗は握りつぶし、認証の流れには影響させない。
 */

const STORAGE_KEY = "trailcast:auth-diagnostics";
/** SDK (oauth-client-browser) がログイン中の DID を置くキー。有無だけを見る */
export const SDK_ENTRY_KEY = "@@atproto/oauth-client-browser(sub)";
const MAX_ENTRIES = 100;
/** 復帰イベントからこの時間内の記録を「復帰直後」とみなす */
const RESUME_WINDOW_MS = 60_000;
const DAY_MS = 86_400_000;

const STAGES = [
  "load",
  "restore",
  "refresh",
  "callback",
  "delete",
  "logout",
] as const;
const OUTCOMES = [
  "success",
  /** 復元する対象が無い (未ログイン、または SDK の入口キーが消えている) */
  "no_session",
  "oauth_error",
  "http_error",
  "network_error",
  "timeout",
  /** 更新に失敗したが、OAuth の応答は無い (保存データの不整合など) */
  "refresh_failed",
  "token_invalid",
  /** この端末のログアウトで破棄された */
  "revoked",
  "callback_error",
  "storage_error",
  "type_error",
  "unknown_error",
] as const;
const HTTP_CLASSES = ["none", "network", "3xx", "4xx", "5xx", "other"] as const;
const OAUTH_ERRORS = [
  "none",
  "unknown",
  "invalid_grant",
  "invalid_token",
  "invalid_request",
  "invalid_client",
  "invalid_scope",
  "invalid_dpop_proof",
  "use_dpop_nonce",
  "unauthorized_client",
  "unsupported_grant_type",
  "access_denied",
  "login_required",
  "consent_required",
  "server_error",
  "temporarily_unavailable",
] as const;
const DAY_BANDS = ["<1d", "1-6d", "7-12d", "13-15d", "16d+", "unknown"] as const;
const DISPLAYS = ["browser", "standalone"] as const;
const RESUMES = ["none", "visibilitychange", "online", "both"] as const;

export type AuthStage = (typeof STAGES)[number];
export type AuthOutcome = (typeof OUTCOMES)[number];
export type DayBand = (typeof DAY_BANDS)[number];

export interface AuthFailure {
  outcome: AuthOutcome;
  http: (typeof HTTP_CLASSES)[number];
  oauthError: (typeof OAUTH_ERRORS)[number];
}

export interface AuthDiagnosticEntry extends AuthFailure {
  at: string;
  /** 同じ内容の成功・未ログインが続いたときは 1 件にまとめ、最後の時刻と回数を持つ */
  lastAt: string;
  count: number;
  stage: AuthStage;
  sinceAuthorized: DayBand;
  sinceSuccess: DayBand;
  display: (typeof DISPLAYS)[number];
  online: boolean;
  resume: (typeof RESUMES)[number];
  locks: boolean;
  indexedDb: boolean;
  /**
   * 処理を始める前の、SDK の入口キーの有無。見ていなければ null。
   * delete は SDK がキーを消した後に通知してくるので、いつも null になる
   */
  entryKeyBefore: boolean | null;
  /** 記録した時点の、SDK の入口キーの有無 */
  entryKey: boolean;
}

interface DiagnosticsStore {
  firstAuthorizedAt: string | null;
  lastSuccessAt: string | null;
  entries: AuthDiagnosticEntry[];
}

// ---- 分類 ----

const NO_FAILURE = { http: "none", oauthError: "none" } as const;

/** fetch の通信断。ブラウザごとの固定文言と完全一致したときだけ通信断とみなす */
const NETWORK_MESSAGES: ReadonlySet<string> = new Set([
  "Failed to fetch",
  "Load failed",
  "NetworkError when attempting to fetch resource.",
  "fetch failed",
]);
/** SDK の metadata 取得は、HTTP ステータスをメッセージでしか渡さない */
const METADATA_STATUS = /^Failed to fetch client metadata: (\d{3})$/;

function oneOf<T extends string>(
  list: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return list.find((v) => v === value) ?? fallback;
}

function httpClass(status: number): AuthFailure["http"] {
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500 && status < 600) return "5xx";
  return "other";
}

function classifyOne(err: unknown): AuthFailure | null {
  if (err instanceof TokenRevokedError) {
    return { ...NO_FAILURE, outcome: "revoked" };
  }
  if (err instanceof TokenInvalidError) {
    return { outcome: "token_invalid", http: "4xx", oauthError: "invalid_token" };
  }
  if (err instanceof OAuthResponseError) {
    return {
      outcome: err.error ? "oauth_error" : "http_error",
      http: httpClass(err.status),
      oauthError: err.error ? oneOf(OAUTH_ERRORS, err.error, "unknown") : "none",
    };
  }
  if (err instanceof OAuthCallbackError) {
    const error = err.params.get("error");
    if (!error) return null;
    return {
      outcome: "oauth_error",
      http: "none",
      oauthError: oneOf(OAUTH_ERRORS, error, "unknown"),
    };
  }
  // FetchRequestError の statusCode は SDK が割り当てた値で、応答のステータスではない
  if (err instanceof FetchRequestError) {
    return { outcome: "network_error", http: "network", oauthError: "none" };
  }
  if (err instanceof FetchResponseError) {
    return {
      outcome: "http_error",
      http: httpClass(err.response.status),
      oauthError: "none",
    };
  }
  if (typeof DOMException !== "undefined" && err instanceof DOMException) {
    const timedOut = err.name === "TimeoutError" || err.name === "AbortError";
    return { ...NO_FAILURE, outcome: timedOut ? "timeout" : "storage_error" };
  }
  if (err instanceof TypeError) {
    if (NETWORK_MESSAGES.has(err.message)) {
      return { outcome: "network_error", http: "network", oauthError: "none" };
    }
    const status = METADATA_STATUS.exec(err.message)?.[1];
    if (status) {
      return {
        outcome: "http_error",
        http: httpClass(Number(status)),
        oauthError: "none",
      };
    }
    return { ...NO_FAILURE, outcome: "type_error" };
  }
  return null;
}

/** 例外を cause までたどり、列挙した値だけに変換する */
export function classifyAuthError(error: unknown): AuthFailure {
  let fallback: AuthOutcome = "unknown_error";
  try {
    let current = error;
    for (let depth = 0; depth < 6 && current != null; depth++) {
      const failure = classifyOne(current);
      if (failure) return failure;
      if (fallback === "unknown_error") {
        if (current instanceof TokenRefreshError) fallback = "refresh_failed";
        if (current instanceof OAuthCallbackError) fallback = "callback_error";
      }
      current = current instanceof Error ? current.cause : null;
    }
  } catch {
    // 分類できない例外は fallback のまま返す
  }
  return { ...NO_FAILURE, outcome: fallback };
}

export function dayBand(from: string | null, now: number): DayBand {
  const elapsed = from ? now - Date.parse(from) : NaN;
  // 端末の時計が戻された場合も unknown にする
  if (!(elapsed >= 0)) return "unknown";
  const days = Math.floor(elapsed / DAY_MS);
  if (days < 1) return "<1d";
  if (days < 7) return "1-6d";
  if (days < 13) return "7-12d";
  if (days < 16) return "13-15d";
  return "16d+";
}

// ---- 保存 ----

function toIso(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** 保存値を許可した項目だけで組み直す。知らない項目や値は出力に残さない */
function parseEntry(value: unknown): AuthDiagnosticEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const at = toIso(raw.at);
  const stage = STAGES.find((s) => s === raw.stage);
  if (!at || !stage) return null;
  return {
    at,
    lastAt: toIso(raw.lastAt) ?? at,
    count: Number.isSafeInteger(raw.count) ? Math.max(1, Number(raw.count)) : 1,
    stage,
    outcome: oneOf(OUTCOMES, raw.outcome, "unknown_error"),
    http: oneOf(HTTP_CLASSES, raw.http, "none"),
    oauthError: oneOf(OAUTH_ERRORS, raw.oauthError, "none"),
    sinceAuthorized: oneOf(DAY_BANDS, raw.sinceAuthorized, "unknown"),
    sinceSuccess: oneOf(DAY_BANDS, raw.sinceSuccess, "unknown"),
    display: oneOf(DISPLAYS, raw.display, "browser"),
    online: raw.online === true,
    resume: oneOf(RESUMES, raw.resume, "none"),
    locks: raw.locks === true,
    indexedDb: raw.indexedDb === true,
    entryKeyBefore:
      typeof raw.entryKeyBefore === "boolean" ? raw.entryKeyBefore : null,
    entryKey: raw.entryKey === true,
  };
}

function readStore(): DiagnosticsStore {
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    );
    if (typeof parsed === "object" && parsed !== null) {
      raw = parsed as Record<string, unknown>;
    }
  } catch {
    // 読めない・壊れているときは空から始める
  }
  return {
    firstAuthorizedAt: toIso(raw.firstAuthorizedAt),
    lastSuccessAt: toIso(raw.lastSuccessAt),
    entries: (Array.isArray(raw.entries) ? raw.entries : [])
      .map(parseEntry)
      .filter((e) => e !== null)
      .slice(-MAX_ENTRIES),
  };
}

function writeStore(store: DiagnosticsStore): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

// ---- 実行環境 ----

let _visibleAt = -Infinity;
let _onlineAt = -Infinity;
let _watching = false;

/** スリープ・回線断からの復帰を覚えておく。何度呼んでも登録は 1 回 */
export function watchResumeEvents(): void {
  if (_watching) return;
  try {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") _visibleAt = Date.now();
    });
    window.addEventListener("online", () => {
      _onlineAt = Date.now();
    });
    _watching = true;
  } catch {
    // 復帰の有無が取れないだけなので続行する
  }
}

function resumeKind(now: number): AuthDiagnosticEntry["resume"] {
  const visible = now - _visibleAt <= RESUME_WINDOW_MS;
  const online = now - _onlineAt <= RESUME_WINDOW_MS;
  if (visible && online) return "both";
  if (visible) return "visibilitychange";
  return online ? "online" : "none";
}

function isStandalone(): boolean {
  // iOS Safari のホーム画面起動は navigator.standalone で分かる
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia?.("(display-mode: standalone)").matches === true
  );
}

function hasIndexedDb(): boolean {
  try {
    return Boolean(window.indexedDB);
  } catch {
    return false;
  }
}

/** SDK の入口キーがあるか。値 (DID) は返さない */
export function hasSdkEntryKey(): boolean {
  try {
    return window.localStorage.getItem(SDK_ENTRY_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * SDK の更新・削除の通知が、別タブから届いたものか。
 *
 * SDK は同じ通知を、起きたタブでは直接、ほかのタブでは BroadcastChannel の受信処理の中で
 * 呼ぶ。引数では区別できない (TypeError などは型が変わらない) ため、処理中のイベントで見分ける。
 */
export function isFromOtherTab(): boolean {
  try {
    const event = window.event;
    return (
      event?.type === "message" && event.target instanceof BroadcastChannel
    );
  } catch {
    return false;
  }
}

// ---- 記録 ----

/** 起動や更新のたびに出る、ふだんの成功か */
const isRoutine = (e: AuthDiagnosticEntry) =>
  e.outcome === "success" && (e.stage === "restore" || e.stage === "refresh");

/** 時刻と回数以外が同じか */
function isSameEvent(a: AuthDiagnosticEntry, b: AuthDiagnosticEntry): boolean {
  return (Object.keys(a) as (keyof AuthDiagnosticEntry)[]).every(
    (k) => k === "at" || k === "lastAt" || k === "count" || a[k] === b[k],
  );
}

/**
 * 認証イベントを 1 件記録する。例外は投げない。
 *
 * 失敗のときは `error` に例外をそのまま渡してよい (分類だけを保存する)。
 * `entryKeyBefore` は、処理の前に入口キーを見ていたときだけ渡す。
 */
export function recordAuthEvent(
  stage: AuthStage,
  result: "success" | "no_session" | { error: unknown },
  entryKeyBefore: boolean | null = null,
): void {
  if (typeof window === "undefined") return;
  try {
    const store = readStore();
    const now = Date.now();
    const at = new Date(now).toISOString();
    if (stage === "callback" && result === "success") {
      store.firstAuthorizedAt = at;
    }
    const entry: AuthDiagnosticEntry = {
      at,
      lastAt: at,
      count: 1,
      stage,
      ...(typeof result === "string"
        ? { ...NO_FAILURE, outcome: result }
        : classifyAuthError(result.error)),
      sinceAuthorized: dayBand(store.firstAuthorizedAt, now),
      sinceSuccess: dayBand(store.lastSuccessAt, now),
      display: isStandalone() ? "standalone" : "browser",
      online: window.navigator.onLine,
      resume: resumeKind(now),
      locks: Boolean(window.navigator.locks),
      indexedDb: hasIndexedDb(),
      entryKeyBefore,
      entryKey: hasSdkEntryKey(),
    };

    // ふだんの成功で古い失敗が押し出されないよう、同じ内容なら 1 件にまとめる。
    // 前後関係が崩れないように、失敗や再ログインをまたいではまとめない
    const { entries } = store;
    const from = isRoutine(entry)
      ? entries.findLastIndex((e) => !isRoutine(e)) + 1
      : entry.outcome === "no_session"
        ? entries.length - 1
        : entries.length;
    const same = entries.slice(from).find((e) => isSameEvent(e, entry));
    if (same) {
      same.lastAt = at;
      same.count += 1;
    } else {
      store.entries = [...entries, entry].slice(-MAX_ENTRIES);
    }

    if (stage === "logout") {
      store.firstAuthorizedAt = null;
      store.lastSuccessAt = null;
    } else if (result === "success") {
      store.lastSuccessAt = at;
    }
    writeStore(store);
  } catch {
    // 保存できなくても認証は続ける
  }
}

// ---- 閲覧 ----

export function getAuthDiagnostics(): AuthDiagnosticEntry[] {
  return typeof window === "undefined" ? [] : readStore().entries;
}

/** コピー用。1 行 1 件の JSON */
export function formatAuthDiagnostics(entries: AuthDiagnosticEntry[]): string {
  return entries.map((e) => JSON.stringify(e)).join("\n");
}

/**
 * 記録を消す。日数帯の起点 (初回認可・最終成功の時刻) は残し、
 * 消した後の記録でも経過日数が分かるようにする。消せなければ false。
 */
export function clearAuthDiagnostics(): boolean {
  try {
    writeStore({ ...readStore(), entries: [] });
    return true;
  } catch {
    return false;
  }
}
