import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FetchRequestError,
  FetchResponseError,
  OAuthCallbackError,
  OAuthResponseError,
  SessionGetter,
  TokenInvalidError,
  TokenRefreshError,
} from "@atproto/oauth-client-browser";

/**
 * 認証の境界を、外部通信なしで失敗の種類ごとに再現する。
 *
 * BrowserOAuthClient は IndexedDB が要るので差し替えるが、metadata の取得・トークン更新・
 * 例外クラスは固定版 SDK の実物を使う。
 */
const sdk = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@atproto/oauth-client-browser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@atproto/oauth-client-browser")>()),
  BrowserOAuthClient: { load: sdk.load },
}));

const DID = "did:plc:secretuser0000000000000";
const HANDLE = "secret-user.example.com";
const JWT = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJzZWNyZXQifQ.c2lnbmF0dXJl";
const REFRESH_TOKEN = "ref-secret-refresh-token";
const CODE = "cod-secret-code";
const STATE = "secret-state-value";
const VERIFIER = "secret-pkce-verifier-dBjftJeZ4CVP";
const PRIVATE_KEY = "secret-private-key-d-870MB6gfuTJ4";
const EXCHANGED_ACCESS = "acc-secret-exchanged-token";
const EXCHANGED_REFRESH = "ref-secret-exchanged-token";
const SECRETS = [
  DID,
  HANDLE,
  JWT,
  REFRESH_TOKEN,
  CODE,
  STATE,
  VERIFIER,
  PRIVATE_KEY,
  EXCHANGED_ACCESS,
  EXCHANGED_REFRESH,
];
const RAW_MESSAGE = `raw message https://pds.example.com/x?code=${CODE}&state=${STATE} ${SECRETS.join(" ")}`;

const LOG_KEY = "trailcast:auth-diagnostics";
const SUB_KEY = "@@atproto/oauth-client-browser(sub)";
const NOW = new Date("2026-12-31T00:00:00.000Z");
const DAY = 86_400_000;

type Hooks = {
  fetch?: typeof fetch;
  onSessionUpdated: (sub: string, session: unknown) => void;
  onSessionDeleted: (sub: string, cause: unknown) => void;
};
type Tab = Awaited<ReturnType<typeof openTab>>;

let storage: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;

/** タブを 1 つ開く。localStorage は共有し、モジュールの状態と window は別にする */
async function openTab() {
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const nav = { onLine: true, locks: {} as object | undefined };
  const media = { standalone: false };
  const win = Object.assign(new EventTarget(), {
    localStorage: globalThis.localStorage,
    indexedDB: {},
    navigator: nav,
    matchMedia: () => ({ matches: media.standalone }),
    location: new URL("https://trailcast.example.com/"),
  });
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.resetModules();
  const diag = await import("@/lib/auth-diagnostics");
  const atp = await import("@/lib/atp-agent");
  const { useAuthStore, watchAuthReconnect } = await import("@/lib/stores/auth-store");
  watchAuthReconnect();
  return { ...diag, atp, store: useAuthStore, win, doc, nav, media };
}

/** init() の挙動だけを差し替えた client。hooks は load に渡されたものを返す */
function mockClient(init: () => Promise<unknown>, callback = false) {
  const captured = {} as { hooks: Hooks };
  sdk.load.mockImplementation(async (options: Hooks) => {
    captured.hooks = options;
    return {
      init,
      initCallback: init,
      restore: async () => (await init() as { session: unknown })?.session,
      readCallbackParams: () =>
        callback ? new URLSearchParams({ code: CODE, state: STATE }) : null,
      findRedirectUrl: () => (callback ? "https://trailcast.example.com/" : undefined),
    };
  });
  return captured;
}

/** SDK の initRestore と同じく、失敗したら入口キーを消して投げ直す */
const failRestore = (error: unknown) => async () => {
  storage.delete(SUB_KEY);
  throw error;
};

function fakeSession(signOut = async () => {}) {
  return {
    sub: DID,
    did: DID,
    signOut,
    fetchHandler: async () => Response.json({ did: DID, handle: HANDLE }),
  };
}

function oauthError(status: number, error?: string) {
  return new OAuthResponseError(
    Response.json({}, { status }),
    error ? { error, error_description: RAW_MESSAGE } : {},
  );
}

function seedDates(firstAuthorizedDays: number, lastSuccessDays: number) {
  storage.set(
    LOG_KEY,
    JSON.stringify({
      firstAuthorizedAt: new Date(+NOW - firstAuthorizedDays * DAY).toISOString(),
      lastSuccessAt: new Date(+NOW - lastSuccessDays * DAY).toISOString(),
    }),
  );
}

function expectNoSecrets(text: string) {
  for (const secret of SECRETS) {
    expect(text).not.toContain(secret);
  }
  expect(text).not.toMatch(/did:|https?:|eyJ|code=|state=|raw message|stack/i);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  storage = new Map([[SUB_KEY, DID]]);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  fetchMock = vi.fn(async () => {
    throw new Error("外部通信は禁止");
  });
  vi.stubGlobal("fetch", fetchMock);
  sdk.load.mockReset();
});

afterEach(() => {
  // どのシナリオでも、保存した内容に機微情報が無いこと
  expectNoSecrets(storage.get(LOG_KEY) ?? "");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("client-metadata.json の取得 (load)", () => {
  async function restoreWithRealLoad(): Promise<Tab> {
    const real = await vi.importActual<
      typeof import("@atproto/oauth-client-browser")
    >("@atproto/oauth-client-browser");
    sdk.load.mockImplementation((o) => real.BrowserOAuthClient.load(o));
    const tab = await openTab();
    await tab.store.getState().restore();
    return tab;
  }

  it.each([
    [503, "5xx"],
    [404, "4xx"],
  ])("HTTP %i は http_error。入口キーは残る", async (status, http) => {
    fetchMock.mockResolvedValue(new Response(RAW_MESSAGE, { status }));
    const tab = await restoreWithRealLoad();
    expect(tab.store.getState().isAuthenticated).toBe(false);
    expect(tab.getAuthDiagnostics()).toMatchObject([
      { stage: "load", outcome: "http_error", http, entryKey: true },
    ]);
  });

  it("通信断は network_error", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const tab = await restoreWithRealLoad();
    expect(tab.getAuthDiagnostics()).toMatchObject([
      { stage: "load", outcome: "network_error", http: "network", entryKey: true },
    ]);
  });
});

describe("復元 (restore)", () => {
  it("成功すると、更新前の最終成功からの日数帯で記録する", async () => {
    seedDates(8, 2);
    mockClient(async () => ({ session: fakeSession() }));
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(tab.store.getState()).toMatchObject({ isAuthenticated: true, did: DID });
    expect(tab.getAuthDiagnostics()).toMatchObject([
      {
        stage: "restore",
        outcome: "success",
        sinceAuthorized: "7-12d",
        sinceSuccess: "1-6d",
      },
    ]);
    expect(JSON.parse(storage.get(LOG_KEY)!).lastSuccessAt).toBe(NOW.toISOString());
  });

  it("保存済みセッションが無ければ no_session", async () => {
    storage.delete(SUB_KEY);
    mockClient(async () => undefined);
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(tab.getAuthDiagnostics()).toMatchObject([
      { stage: "restore", outcome: "no_session", entryKeyBefore: false },
    ]);
  });

  it("オフラインの通信断は network_error。入口キーが消えたことも残る", async () => {
    mockClient(failRestore(new TypeError("Load failed")));
    const tab = await openTab();
    tab.nav.onLine = false;
    await tab.store.getState().restore();
    expect(tab.store.getState().isAuthenticated).toBe(false);
    expect(tab.getAuthDiagnostics()).toMatchObject([
      {
        stage: "restore",
        outcome: "network_error",
        online: false,
        entryKeyBefore: true,
        entryKey: false,
      },
    ]);
  });

  it("restore を同時に 2 回呼んでも記録は 1 件", async () => {
    mockClient(async () => ({ session: fakeSession() }));
    const tab = await openTab();
    await Promise.all([
      tab.store.getState().restore(),
      tab.store.getState().restore(),
    ]);
    expect(tab.getAuthDiagnostics()).toMatchObject([{ count: 1 }]);
  });

  it("localStorage が使えなくても認証の結果は変わらない", async () => {
    mockClient(async () => ({ session: fakeSession() }));
    const tab = await openTab();
    tab.win.localStorage = {
      getItem: () => {
        throw new DOMException("denied", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
      removeItem: () => {},
    } as unknown as Storage;
    await tab.store.getState().restore();
    expect(tab.store.getState().isAuthenticated).toBe(true);
    expect(tab.getAuthDiagnostics()).toEqual([]);
    expect(tab.clearAuthDiagnostics()).toBe(false);
  });
});

describe("コールバック (callback)", () => {
  it("成功で初回認可の日時を置き、処理中の SDK の通知は記録しない", async () => {
    seedDates(15, 1);
    const client = mockClient(async () => {
      client.hooks.onSessionDeleted(DID, new TokenInvalidError(DID as never));
      client.hooks.onSessionUpdated(DID, { tokenSet: { access_token: JWT } });
      return { session: fakeSession(), state: STATE };
    }, true);
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(tab.getAuthDiagnostics()).toMatchObject([
      { stage: "callback", outcome: "success", sinceAuthorized: "<1d" },
    ]);
  });

  it("ユーザーが認可を取り消すと access_denied", async () => {
    const params = new URLSearchParams({
      error: "access_denied",
      error_description: RAW_MESSAGE,
      state: STATE,
    });
    mockClient(async () => {
      throw new OAuthCallbackError(params, RAW_MESSAGE, STATE);
    }, true);
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(tab.getAuthDiagnostics()).toMatchObject([
      { stage: "callback", outcome: "oauth_error", oauthError: "access_denied" },
    ]);
  });
});

/** 固定版 SDK の SessionGetter を、共有の保存領域と偽の認可サーバーで動かす */
function sessionGetter(
  sessions: Map<string, unknown>,
  refresh: (tokenSet: { refresh_token: string }) => Promise<unknown>,
  hooks: Hooks,
  usingLock: (name: string, fn: () => unknown) => unknown,
) {
  return new SessionGetter(
    {
      get: async (k: string) => sessions.get(k),
      set: async (k: string, v: unknown) => void sessions.set(k, v),
      del: async (k: string) => void sessions.delete(k),
    } as never,
    { fromIssuer: async () => ({ refresh, authMethod: "none" }) } as never,
    { hasImplementationLock: true, usingLock } as never,
    hooks as never,
  );
}

function expiredSession() {
  return {
    dpopKey: {},
    authMethod: "none",
    tokenSet: {
      sub: DID,
      iss: "https://pds.example.com",
      access_token: JWT,
      refresh_token: REFRESH_TOKEN,
      expires_at: new Date(+NOW - 1000).toISOString(),
    },
  };
}

/** 別タブからの通知として hook を呼ぶ。ブラウザは受信処理の間だけ window.event を置く */
function receive(hook: () => void) {
  const channel = new BroadcastChannel("test");
  const win = window as { event?: unknown };
  win.event = { type: "message", target: channel };
  try {
    hook();
  } finally {
    win.event = undefined;
    channel.close();
  }
}

const noLock = (_name: string, fn: () => unknown) => fn();

describe("トークン更新と削除通知 (固定版 SDK の SessionGetter)", () => {
  it("14 日前後の invalid_grant は delete と restore の両方に残る", async () => {
    seedDates(14, 1);
    const sessions = new Map<string, unknown>([[DID, expiredSession()]]);
    const client = mockClient(async () => {
      const getter = sessionGetter(
        sessions,
        async () => {
          throw oauthError(400, "invalid_grant");
        },
        client.hooks,
        noLock,
      );
      return getter.getSession(DID as never).catch((e) => failRestore(e)());
    });
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(sessions.size).toBe(0);
    expect(storage.has("trailcast:last-did")).toBe(false);
    expect(tab.store.getState()).toMatchObject({ needsLogin: true, needsRetry: false });
    const expected = {
      outcome: "oauth_error",
      oauthError: "invalid_grant",
      http: "4xx",
      sinceAuthorized: "13-15d",
      sinceSuccess: "1-6d",
    };
    expect(tab.getAuthDiagnostics()).toMatchObject([
      { stage: "delete", ...expected, entryKeyBefore: null },
      { stage: "restore", ...expected, entryKeyBefore: true, entryKey: false },
    ]);
  });

  it("初回移行中の fetch 失敗でも保存済みセッションを維持し、online で復元する", async () => {
    const sessions = new Map<string, unknown>([[DID, expiredSession()]]);
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const refresh = vi.fn(async (tokens: object) => {
      if (refresh.mock.calls.length === 1) await client.hooks.fetch!("https://issuer.example.com/");
      return { ...tokens, expires_at: new Date(+NOW + 3_600_000).toISOString() };
    });
    const client = mockClient(async () => {
      const getter = sessionGetter(sessions, refresh, client.hooks, noLock);
      await getter.getSession(DID as never).catch((e) => failRestore(e)());
      return { session: fakeSession() };
    });
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(sessions.size).toBe(1);
    expect(storage.has(SUB_KEY)).toBe(false);
    expect(tab.atp.getOptionalAgent()).toBeNull();
    expect(tab.store.getState().needsRetry).toBe(true);
    tab.win.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(tab.store.getState().isAuthenticated).toBe(true));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("認可サーバーの 5xx ではセッションを消さず、削除も記録しない", async () => {
    const sessions = new Map<string, unknown>([[DID, expiredSession()]]);
    const client = mockClient(async () => ({ session: fakeSession() }));
    const tab = await openTab();
    await tab.store.getState().restore();
    const getter = sessionGetter(
      sessions,
      async () => {
        throw oauthError(503);
      },
      client.hooks,
      noLock,
    );
    await expect(getter.getSession(DID as never)).rejects.toThrow();
    expect(sessions.size).toBe(1);
    expect(tab.getAuthDiagnostics().map((e) => e.stage)).toEqual(["restore"]);
  });

  it("2 タブで同時に期限切れになっても、排他があれば更新は 1 回", async () => {
    seedDates(3, 0);
    const sessions = new Map<string, unknown>([[DID, expiredSession()]]);
    const refresh = vi.fn(async (tokenSet: object) => ({
      ...tokenSet,
      refresh_token: "ref-secret-rotated",
      expires_at: new Date(+NOW + 3_600_000).toISOString(),
    }));
    let tail: Promise<unknown> = Promise.resolve();
    const lock = (_name: string, fn: () => unknown) => (tail = tail.then(fn, fn));

    const clientA = mockClient(async () => ({ session: fakeSession() }));
    const tabA = await openTab();
    await tabA.store.getState().restore();
    const clientB = mockClient(async () => ({ session: fakeSession() }));
    const tabB = await openTab();
    await tabB.store.getState().restore();

    const [a, b] = await Promise.all(
      [clientA, clientB].map((c) =>
        sessionGetter(sessions, refresh, c.hooks, lock).getSession(DID as never),
      ),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(a.tokenSet.refresh_token).toBe(b.tokenSet.refresh_token);
    expect(tabB.getAuthDiagnostics()).toMatchObject([
      { stage: "restore", outcome: "success", count: 2 },
      { stage: "refresh", outcome: "success", count: 1 },
    ]);
  });

  it("別タブから届いた更新・削除は記録せず、起きたタブの記録だけを残す", async () => {
    seedDates(3, 0);
    const sessions = new Map<string, unknown>([[DID, expiredSession()]]);
    const clientA = mockClient(async () => ({ session: fakeSession() }));
    const tabA = await openTab();
    await tabA.store.getState().restore();
    const clientB = mockClient(async () => ({ session: fakeSession() }));
    const tabB = await openTab();
    await tabB.store.getState().restore();

    // SDK と同じく、別タブへ送ってから自分の hook を呼ぶ
    const refresh = vi.fn(async (tokenSet: object): Promise<unknown> => ({
      ...tokenSet,
      access_token: EXCHANGED_ACCESS,
    }));
    const getter = sessionGetter(
      sessions,
      refresh,
      {
        onSessionUpdated: (sub, session) => {
          receive(() => clientB.hooks.onSessionUpdated(sub, structuredClone(session)));
          clientA.hooks.onSessionUpdated(sub, session);
        },
        onSessionDeleted: (sub, cause) => {
          storage.delete(SUB_KEY);
          receive(() => clientB.hooks.onSessionDeleted(sub, structuredClone(cause)));
          clientA.hooks.onSessionDeleted(sub, cause);
        },
      },
      noLock,
    );
    await getter.getSession(DID as never, true);
    await getter.getSession(DID as never, true);
    refresh.mockRejectedValue(oauthError(400, "invalid_grant"));
    await expect(getter.getSession(DID as never, true)).rejects.toThrow();

    for (const tab of [tabA, tabB]) {
      expect(tab.store.getState().needsLogin).toBe(true);
      expect(tab.atp.getOptionalAgent()).toBeNull();
    }
    // 3 回とも両タブに通知が届くが、更新 2 回・削除 1 回として残る
    expect(
      tabB
        .getAuthDiagnostics()
        .filter((e) => e.stage !== "restore")
        .map((e) => [e.stage, e.outcome, e.count]),
    ).toEqual([
      ["refresh", "success", 2],
      ["delete", "oauth_error", 1],
    ]);
  });

  it("単独の delete は、入口キーが消えた後に届くので entryKeyBefore を未観測にする", async () => {
    const client = mockClient(async () => ({ session: fakeSession() }));
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(storage.has(SUB_KEY)).toBe(true);
    // SDK の onSessionDeleted と同じ順序: 入口キーを消してから通知する
    storage.delete(SUB_KEY);
    client.hooks.onSessionDeleted(DID, new TokenInvalidError(DID as never));
    expect(tab.getAuthDiagnostics().at(-1)).toMatchObject({
      stage: "delete",
      outcome: "token_invalid",
      entryKeyBefore: null,
      entryKey: false,
    });
  });

  it("スリープ・オンライン復帰の直後だけ resume が付く", async () => {
    const client = mockClient(async () => ({ session: fakeSession() }));
    const tab = await openTab();
    await tab.store.getState().restore();
    const deleted = () => {
      client.hooks.onSessionDeleted(DID, new TypeError("Failed to fetch"));
      return tab.getAuthDiagnostics().at(-1)!.resume;
    };

    tab.doc.visibilityState = "hidden";
    tab.doc.dispatchEvent(new Event("visibilitychange"));
    expect(deleted()).toBe("none");
    vi.setSystemTime(+NOW + 8 * 3_600_000);
    tab.doc.visibilityState = "visible";
    tab.doc.dispatchEvent(new Event("visibilitychange"));
    expect(deleted()).toBe("visibilitychange");
    tab.win.dispatchEvent(new Event("online"));
    expect(deleted()).toBe("both");
    vi.setSystemTime(Date.now() + 61_000);
    expect(deleted()).toBe("none");
  });
});

describe("ログアウト (logout)", () => {
  it.each([
    ["成功", async () => {}, "success"],
    [
      "通信断",
      async () => {
        throw new TypeError("Failed to fetch");
      },
      "network_error",
    ],
  ])("%sを記録し、日数帯の起点を消す", async (_label, signOut, outcome) => {
    seedDates(3, 1);
    mockClient(async () => ({ session: fakeSession(signOut) }));
    const tab = await openTab();
    await tab.store.getState().restore();
    const signedOut = tab.store.getState().logout();
    storage.delete(SUB_KEY);
    await signedOut;
    expect(tab.store.getState().isAuthenticated).toBe(false);
    expect(tab.getAuthDiagnostics().at(-1)).toMatchObject({
      stage: "logout",
      outcome,
      sinceAuthorized: "1-6d",
      entryKeyBefore: true,
      entryKey: false,
    });
    expect(JSON.parse(storage.get(LOG_KEY)!)).toMatchObject({
      firstAuthorizedAt: null,
      lastSuccessAt: null,
    });
  });
});

describe("分類と保存", () => {
  it("例外を列挙値だけに変換する", async () => {
    const { classifyAuthError } = await openTab();
    const request = new Request("https://pds.example.com/");
    const cases: [unknown, string, string, string][] = [
      [oauthError(401, "invalid_token"), "oauth_error", "4xx", "invalid_token"],
      [oauthError(400, RAW_MESSAGE), "oauth_error", "4xx", "unknown"],
      [oauthError(502), "http_error", "5xx", "none"],
      [new TokenInvalidError(DID as never), "token_invalid", "4xx", "invalid_token"],
      [new TokenRefreshError(DID as never, RAW_MESSAGE), "refresh_failed", "none", "none"],
      [new FetchRequestError(request, 502, RAW_MESSAGE), "network_error", "network", "none"],
      [
        new FetchResponseError(new Response(null, { status: 404 }), 502, RAW_MESSAGE),
        "http_error",
        "4xx",
        "none",
      ],
      [new DOMException(RAW_MESSAGE, "TimeoutError"), "timeout", "none", "none"],
      [new DOMException(RAW_MESSAGE, "InvalidStateError"), "storage_error", "none", "none"],
      [new TypeError(RAW_MESSAGE), "type_error", "none", "none"],
      [new Error(RAW_MESSAGE), "unknown_error", "none", "none"],
      [RAW_MESSAGE, "unknown_error", "none", "none"],
      [undefined, "unknown_error", "none", "none"],
    ];
    for (const [error, outcome, http, oauth] of cases) {
      expect(classifyAuthError(error)).toEqual({ outcome, http, oauthError: oauth });
    }
  });

  it("日数帯の境界", async () => {
    const { dayBand } = await openTab();
    const band = (days: number) =>
      dayBand(new Date(+NOW - days * DAY).toISOString(), +NOW);
    expect([0, 0.99, 1, 6.9, 7, 12.9, 13, 15.9, 16].map(band)).toEqual([
      "<1d", "<1d", "1-6d", "1-6d", "7-12d", "7-12d", "13-15d", "13-15d", "16d+",
    ]);
    expect(band(-1)).toBe("unknown");
    expect(dayBand(null, +NOW)).toBe("unknown");
  });

  it("standalone と Locks の有無を記録する", async () => {
    const tab = await openTab();
    tab.media.standalone = true;
    tab.nav.locks = undefined;
    tab.recordAuthEvent("restore", "success");
    expect(tab.getAuthDiagnostics()).toMatchObject([
      { display: "standalone", locks: false, indexedDb: true },
    ]);
  });

  it("同じ成功はまとめるが、失敗をまたいではまとめない", async () => {
    const tab = await openTab();
    tab.recordAuthEvent("callback", "success");
    for (let i = 0; i < 3; i++) {
      tab.recordAuthEvent("restore", "success");
      tab.recordAuthEvent("refresh", "success");
    }
    tab.recordAuthEvent("restore", { error: new Error(RAW_MESSAGE) });
    tab.recordAuthEvent("restore", "no_session");
    tab.recordAuthEvent("restore", "no_session");
    tab.recordAuthEvent("restore", "success");
    expect(
      tab.getAuthDiagnostics().map((e) => [e.stage, e.outcome, e.count]),
    ).toEqual([
      ["callback", "success", 1],
      ["restore", "success", 3],
      ["refresh", "success", 3],
      ["restore", "unknown_error", 1],
      ["restore", "no_session", 2],
      ["restore", "success", 1],
    ]);
  });

  it("100 件を超えたら古いものから捨てる", async () => {
    const tab = await openTab();
    tab.recordAuthEvent("callback", "success");
    for (let i = 0; i < 105; i++) {
      tab.recordAuthEvent("restore", { error: new Error("x") });
    }
    const entries = tab.getAuthDiagnostics();
    expect(entries).toHaveLength(100);
    expect(entries.some((e) => e.stage === "callback")).toBe(false);
    // 100 件すべて失敗でも容量は数十 KB に収まる
    expect(storage.get(LOG_KEY)!.length).toBeLessThan(50_000);
  });

  it("verifier・秘密鍵・交換後のトークンを渡されても、保存値とコピー文字列に残さない", async () => {
    const session = {
      dpopKey: { jwk: { kty: "EC", d: PRIVATE_KEY } },
      tokenSet: {
        sub: DID,
        access_token: EXCHANGED_ACCESS,
        refresh_token: EXCHANGED_REFRESH,
      },
      verifier: VERIFIER,
    };
    const error = Object.assign(new Error(RAW_MESSAGE, { cause: session }), session);
    const client = mockClient(async () => {
      throw new OAuthCallbackError(
        new URLSearchParams({ code: CODE, state: STATE, code_verifier: VERIFIER }),
        RAW_MESSAGE,
        STATE,
        error,
      );
    }, true);
    const tab = await openTab();
    await tab.store.getState().restore();
    client.hooks.onSessionUpdated(DID, session);
    client.hooks.onSessionDeleted(DID, error);
    client.hooks.onSessionDeleted(DID, session);
    client.hooks.onSessionDeleted(DID, oauthError(400, EXCHANGED_REFRESH));

    const entries = tab.getAuthDiagnostics();
    expect(entries.map((e) => e.stage)).toEqual([
      "callback",
      "refresh",
      "delete",
      "delete",
      "delete",
    ]);
    expectNoSecrets(storage.get(LOG_KEY)!);
    expectNoSecrets(tab.formatAuthDiagnostics(entries));
  });

  it("保存値が書き換えられていても、許可していない値は出力しない", async () => {
    const tab = await openTab();
    storage.set(
      LOG_KEY,
      JSON.stringify({
        entries: [
          { at: NOW.toISOString(), stage: "restore", outcome: RAW_MESSAGE, oauthError: JWT, message: RAW_MESSAGE },
          { at: NOW.toISOString(), stage: RAW_MESSAGE },
          { at: DID, stage: "restore" },
          null,
        ],
      }),
    );
    const entries = tab.getAuthDiagnostics();
    expect(entries).toHaveLength(1);
    expectNoSecrets(tab.formatAuthDiagnostics(entries));
    storage.set(LOG_KEY, "{broken");
    expect(tab.getAuthDiagnostics()).toEqual([]);
    storage.delete(LOG_KEY);
  });

  it("消去しても日数帯の起点は残る", async () => {
    seedDates(14, 1);
    const tab = await openTab();
    tab.recordAuthEvent("restore", "success");
    expect(tab.clearAuthDiagnostics()).toBe(true);
    expect(tab.getAuthDiagnostics()).toEqual([]);
    tab.recordAuthEvent("restore", "success");
    expect(tab.getAuthDiagnostics()).toMatchObject([{ sinceAuthorized: "13-15d" }]);
  });
});

describe("復元の再試行とアカウントの切り替え", () => {
  const last = "trailcast:last-did";

  it("metadata の取得失敗後に手動で再試行し、次の起動は DID で復元する", async () => {
    const init = vi.fn(async () => ({ session: fakeSession() }));
    mockClient(init);
    sdk.load.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(tab.store.getState().needsRetry).toBe(true);
    expect(tab.atp.getOptionalAgent()).toBeNull();
    await tab.store.getState().restore();
    expect(init).toHaveBeenCalledTimes(1);
    expect(storage.get(last)).toBe(DID);
    storage.delete(SUB_KEY);
    const restore = vi.fn(async () => fakeSession());
    sdk.load.mockResolvedValue({ init, restore, readCallbackParams: () => null });
    const next = await openTab();
    await next.store.getState().restore();
    expect(restore).toHaveBeenCalledWith(DID);
    expect(init).toHaveBeenCalledTimes(1);
    expect(next.store.getState().isAuthenticated).toBe(true);
  });

  it("callback は一度だけ処理し、旧 DID の削除通知は無視し、logout 後に再初期化する", async () => {
    const old = "did:plc:old";
    storage.set(last, old);
    storage.set(SUB_KEY, old);
    const callback = vi.fn(async () => ({ session: fakeSession(), state: STATE }));
    const init = vi.fn(async () => undefined);
    sdk.load.mockResolvedValue({
      initCallback: callback,
      initRestore: init,
      readCallbackParams: () => new URLSearchParams({ code: CODE, state: STATE }),
      findRedirectUrl: () => "https://trailcast.example.com/",
    });
    const tab = await openTab();
    const { restore, logout } = tab.store.getState();
    await Promise.all([restore(), restore()]);
    await restore();
    receive(() => sdk.load.mock.calls[0][0].onSessionDeleted(old));
    expect(storage.get(last)).toBe(DID);
    expect(tab.store.getState().isAuthenticated).toBe(true);
    await logout();
    expect(storage.has(last)).toBe(false);
    await restore();
    expect(callback).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledTimes(1);
    expect(tab.store.getState().isAuthenticated).toBe(false);
  });

  it("復元中の他タブ削除後に古い結果が届いても復活しない", async () => {
    storage.set(last, DID);
    const client = mockClient(async () => {
      receive(() => client.hooks.onSessionDeleted(DID, null));
      storage.set(SUB_KEY, DID);
      return { session: fakeSession() };
    });
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(storage.has(last)).toBe(false);
    expect(storage.has(SUB_KEY)).toBe(false);
    expect(tab.store.getState().needsLogin).toBe(true);
    expect(tab.atp.getOptionalAgent()).toBeNull();
  });

  it("削除通知がなくても TokenRefreshError なら再認可を求める", async () => {
    storage.set(last, DID);
    mockClient(failRestore(new TokenRefreshError(DID as never, RAW_MESSAGE)));
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(storage.has(last)).toBe(false);
    expect(tab.store.getState()).toMatchObject({ needsLogin: true, needsRetry: false });
  });
});

it("0.3.41 の IndexedDB v1 から鍵とセッションを読み、通信断のあと再認可なしで復元する", async () => {
  const { IDBFactory } = await import("fake-indexeddb");
  const real = await vi.importActual<typeof import("@atproto/oauth-client-browser")>(
    "@atproto/oauth-client-browser",
  );
  vi.stubGlobal("indexedDB", new IDBFactory());
  const did = "did:plc:abcdefghijklmnopqrstuvwx";
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"],
  );
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("@atproto-oauth-client", 1);
    request.onupgradeneeded = () => {
      for (const name of [
        "state", "session", "didCache", "dpopNonceCache", "handleCache",
        "authorizationServerMetadataCache", "protectedResourceMetadataCache",
      ]) {
        const store = request.result.createObjectStore(name, { autoIncrement: true });
        store.createIndex("expiresAt", "expiresAt");
        if (name === "session") {
          store.put({ value: {
            authMethod: "none",
            dpopKey: { keyPair, keyId: "test-key" },
            tokenSet: { ...expiredSession().tokenSet, sub: did },
          } }, did);
        }
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
  });
  storage.set(SUB_KEY, did);
  const tab = await openTab();
  tab.win.location = new URL("http://127.0.0.1:3000/");
  vi.stubGlobal("location", tab.win.location);
  const factory = vi.spyOn(real.OAuthServerFactory.prototype, "fromIssuer");
  let client!: InstanceType<typeof real.BrowserOAuthClient>;
  sdk.load.mockImplementation(async (opts) => {
    client = await real.BrowserOAuthClient.load(opts);
    return client;
  });
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  factory.mockImplementation(async (_iss, authMethod, dpopKey) => ({
    authMethod, dpopKey, serverMetadata: {},
    refresh: async (tokens: object) => {
      if (!fetchMock.mock.calls.length) {
        const { fetch } = client;
        await fetch("https://issuer.example.com/");
      }
      return { ...tokens, expires_at: new Date(+NOW + 3600000).toISOString() };
    },
  } as never));
  try {
    await expect(tab.atp.initAuth()).rejects.toThrow("OAuth network failure");
    expect(storage.has(SUB_KEY)).toBe(false);
    await expect(tab.atp.initAuth()).resolves.toEqual({ did, isCallback: false });
    expect(storage.get(SUB_KEY)).toBe(did);
    expect(factory.mock.calls.at(-1)?.[2].kid).toBe("test-key");
  } finally {
    await client?.dispose();
  }
});

describe("復元を続けられない場合の閲覧と再ログイン", () => {
  it("未ログインで metadata が 500 なら再試行を強制しない", async () => {
    storage.delete(SUB_KEY);
    sdk.load.mockRejectedValue(new TypeError("Failed to fetch client metadata: 500"));
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(tab.store.getState()).toMatchObject({
      needsRetry: false, needsLogin: false, isAuthenticated: false, isLoading: false,
    });
  });

  it("再試行をやめると両方のキーを消し、online でも復元しない", async () => {
    storage.set("trailcast:last-did", DID);
    sdk.load.mockRejectedValue(new Error("invalid_client"));
    const tab = await openTab();
    await tab.store.getState().restore();
    expect(tab.store.getState().needsRetry).toBe(true);
    await tab.store.getState().logout();
    tab.win.dispatchEvent(new Event("online"));
    expect(sdk.load).toHaveBeenCalledTimes(1);
    expect(storage.has("trailcast:last-did")).toBe(false);
    expect(storage.has(SUB_KEY)).toBe(false);
    expect(tab.store.getState().needsRetry).toBe(false);
  });

  it.each([400, 503])("HTTP %i の応答本文が途切れてもセッションを残す", async (status) => {
    const cause = new TypeError("Failed to fetch");
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"error":'));
      },
      pull(controller) {
        controller.error(cause);
      },
    });
    fetchMock.mockResolvedValue(new Response(body, {
      status, headers: { "DPoP-Nonce": "test", "Content-Type": "application/json" },
    }));
    const sessions = new Map<string, unknown>([[DID, expiredSession()]]);
    const client = mockClient(async () => ({ session: fakeSession() }));
    const tab = await openTab();
    await tab.store.getState().restore();
    const getter = sessionGetter(sessions, async () => {
      const response = await client.hooks.fetch!("https://issuer.example.com/");
      return response.json();
    }, client.hooks, noLock);
    await expect(getter.getSession(DID as never)).rejects.toMatchObject({ cause });
    expect(sessions.has(DID)).toBe(true);
    expect(tab.store.getState().isAuthenticated).toBe(true);
    expect(storage.get("trailcast:last-did")).toBe(DID);
  });
});
