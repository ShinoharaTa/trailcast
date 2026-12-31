import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { syncIndex } from "@/lib/index-api";
import { NSID_POST, NSID_THREAD, parseAtUri } from "./_atproto";
import type { D1Database, D1PreparedStatement } from "./_types";
import { buildOgpMetaForUrl } from "./_ogp";
import { onRequestPost as post } from "./api/index/post";
import { onRequestPost as sync } from "./api/index/sync";
import { onRequestGet as status } from "./api/index/status";

const did = "did:plc:" + "a".repeat(24);
const other = "did:web:other.example";
const uri = `at://${did}/${NSID_POST}/key`;
const thread = `at://${did}/${NSID_THREAD}/thread`;
const record = { uri, cid: "new", value: { thread, checkpointAt: "2025" } };
const gc = { did, phase: "gc", startedAt: "2999-01-01T00:00:00.000Z" };
let sql: DatabaseSync;

const DB: D1Database = {
  prepare(query) {
    const statement = sql.prepare(query);
    let args: SQLInputValue[] = [];
    return {
      bind(...values) {
        args = values as SQLInputValue[];
        return this;
      },
      async first<T>() {
        return (statement.get(...args) as T | undefined) ?? null;
      },
      async all<T>() {
        return { success: true, results: statement.all(...args) as T[] };
      },
      async run() {
        statement.run(...args);
        return { success: true, results: [] };
      },
    };
  },
  async batch<T>(statements: D1PreparedStatement[]) {
    for (const statement of statements) await statement.run();
    return [] as { success: boolean; results: T[] }[];
  },
};

function context(body: object) {
  const request = new Request("https://index.example", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return { request, env: { DB } };
}

function insert(key = "key") {
  sql.prepare("INSERT INTO post_index VALUES (?, ?, ?, ?, ?, ?)").run(
    `at://${did}/${NSID_POST}/${key}`, thread, did, "old", "2024", "2024",
  );
}
/** 直前の処理と同じミリ秒でも GC の対象になるよう、全行を古くする。 */
const ageRows = () => sql.exec("UPDATE post_index SET indexed_at = '2024'");
const rows = () => sql.prepare("SELECT * FROM post_index").all();
const state = () => sql.prepare("SELECT * FROM sync_state").get();
const didDocument = () => Response.json({
  service: [{ id: "#atproto_pds", serviceEndpoint: "https://pds.example" }],
});
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 呼び出し時のオプションを検証する
const mockFetch = vi.fn(async (input: string, init?: RequestInit) => {
  const url = new URL(input);
  if (url.pathname.endsWith("listRecords")) return Response.json({ records: [] });
  if (url.searchParams.get("collection") === NSID_THREAD) {
    return Response.json({ uri: thread, value: { visibility: "public" } });
  }
  if (url.pathname.endsWith("getRecord")) return new Response(null, { status: 404 });
  return didDocument();
});

beforeEach(() => {
  sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("db/schema.sql", "utf8"));
  insert();
  mockFetch.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", mockFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sql.close();
});

it("空ページで走査を終えても古い行と同期状態を変更しない", async () => {
  const before = rows();
  const response = await sync(context({ did, cursor: "end", startedAt: gc.startedAt }));
  expect(await response.json()).toMatchObject({ done: true, startedAt: expect.any(String) });
  expect(rows()).toEqual(before);
  expect(state()).toBeUndefined();
});

it("未来の開始時刻でも GC で公開投稿を再確認して保持する", async () => {
  mockFetch.mockResolvedValueOnce(didDocument()).mockResolvedValueOnce(Response.json(record));
  expect(await (await sync(context(gc))).json()).toMatchObject({ done: true, postCount: 1 });
  expect(rows()).toMatchObject([{ cid: "new" }]);
});

it("走査後に GC で削除済みの投稿を 16 件ずつ処理し、最後だけ同期状態を更新する", async () => {
  for (let i = 0; i < 16; i++) insert(String(i));
  const { startedAt } = await (await sync(context({ did }))).json();
  expect(rows()).toHaveLength(17);
  const batch = () => sync(context({ ...gc, startedAt }));
  expect(await (await batch()).json()).toMatchObject({ done: false });
  expect(rows()).toHaveLength(1);
  expect(state()).toBeUndefined();
  expect(await (await batch()).json()).toMatchObject({ done: true, postCount: 0 });
  expect(rows()).toHaveLength(0);
  expect(state()).toMatchObject({ post_count: 0 });
});

it("他人の URI は公開・対象外のどちらでも走査で変更しない", async () => {
  const before = rows();
  mockFetch.mockResolvedValueOnce(didDocument()).mockResolvedValueOnce(
    Response.json({ records: [record, { ...record, value: {} }] }),
  );
  expect((await sync(context({ did: other }))).status).toBe(200);
  expect(rows()).toEqual(before);
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it("post と GC は URI 不一致で 502 を返し、行を保持する", async () => {
  const before = rows();
  for (const run of [() => post(context({ postUri: uri })), () => sync(context(gc))]) {
    mockFetch.mockResolvedValueOnce(didDocument()).mockResolvedValueOnce(
      Response.json({ ...record, uri: uri + "2" }),
    );
    expect((await run()).status).toBe(502);
    expect(rows()).toEqual(before);
  }
  expect(state()).toBeUndefined();
});

it.each([
  "example.org", "did:web:Example.org", "did:plc:short", "did:web:host:path", "did:web:host?x#",
  "did:web:example.org:443", "did:web:localhost", "did:web:127.0.0.1",
  "did:web:0x7f.1", "did:web:[::1]", "did:web:example.org/path",
])("不正な repo %s は外部通信前に拒否する", async (repo) => {
  expect((await post(context({ postUri: uri.replace(did, repo) }))).status).toBe(400);
  expect((await sync(context({ did: repo }))).status).toBe(400);
  const request = new Request("https://index.example/?did=" + encodeURIComponent(repo));
  expect((await status({ request, env: { DB } })).status).toBe(400);
  expect(mockFetch).not.toHaveBeenCalled();
});

it("レコードキーの文字種と長さを検証する", async () => {
  for (const key of ["", ".", "..", "a?", "a#", "a".repeat(513)]) {
    expect((await post(context({ postUri: uri.replace("key", key) }))).status).toBe(400);
  }
  expect(mockFetch).not.toHaveBeenCalled();
  expect(parseAtUri(uri.replace("key", "Az0._:~-".repeat(64)))).toBeTruthy();
});

const page = { scanned: 1, indexed: 1, skipped: 0, startedAt: "2025-01-01", done: false };

it("走査の進捗を維持し GC 完了まで待つ", async () => {
  const progress = vi.fn();
  mockFetch.mockResolvedValueOnce(Response.json({ ...page, done: true }))
    .mockResolvedValueOnce(Response.json({ done: false }))
    .mockResolvedValueOnce(Response.json({ done: true, postCount: 1 }));
  expect(await syncIndex(did, progress)).toEqual({ scanned: 1, indexed: 1, skipped: 0 });
  expect(progress).toHaveBeenCalledTimes(1);
  expect(mockFetch).toHaveBeenCalledTimes(3);
  expect(mockFetch).toHaveBeenLastCalledWith("/api/index/sync", expect.objectContaining({
    body: JSON.stringify({ did, phase: "gc", startedAt: page.startedAt }),
  }));
});

it.each([undefined, "next"])("cursor 欠落・上限到達で成功しない (%s)", async (cursor) => {
  mockFetch.mockImplementation(async () => Response.json({ ...page, cursor }));
  await expect(syncIndex(did)).rejects.toThrow("途中で止まりました");
  expect(mockFetch).toHaveBeenCalledTimes(cursor ? 250 : 1);
});

it("GC はスレッドが非公開になった投稿を削除する", async () => {
  mockFetch.mockResolvedValueOnce(didDocument())
    .mockResolvedValueOnce(Response.json(record))
    .mockResolvedValueOnce(Response.json({ uri: thread, value: { visibility: "private" } }));
  expect((await sync(context(gc))).status).toBe(200);
  expect(rows()).toHaveLength(0);
});

it("GC 途中の検証エラーでは先行する削除も保留する", async () => {
  insert("another");
  const before = rows();
  mockFetch.mockResolvedValueOnce(didDocument())
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockRejectedValueOnce(new Error("offline"));
  expect((await sync(context(gc))).status).toBe(502);
  expect(rows()).toEqual(before);
  expect(state()).toBeUndefined();
});

it("空ページは cursor が返っても終端とする", async () => {
  mockFetch.mockResolvedValueOnce(didDocument()).mockResolvedValueOnce(
    Response.json({ records: [], cursor: "next" }),
  );
  expect(await (await sync(context({ did }))).json()).toMatchObject({ done: true });
});

it("同期日時には現在時刻以下の開始時刻を使い、以前の同期より戻さない", async () => {
  const startedAt = "2025-01-01T00:00:00.000Z";
  for (const time of [startedAt, "2024-01-01T00:00:00.000Z"]) {
    expect((await sync(context({ ...gc, startedAt: time }))).status).toBe(200);
    expect(state()?.last_synced_at).toBe(startedAt);
  }
  const now = Date.now();
  expect((await sync(context(gc))).status).toBe(200);
  const saved = Date.parse(String(state()?.last_synced_at));
  expect(saved).toBeGreaterThanOrEqual(now);
  expect(saved).toBeLessThanOrEqual(Date.now());
});

it("再登録時に投稿 URI と一致しない著者を修復する", async () => {
  sql.prepare("UPDATE post_index SET author_did = ?").run(other);
  mockFetch.mockResolvedValueOnce(didDocument()).mockResolvedValueOnce(Response.json(record));
  expect((await post(context({ postUri: uri }))).status).toBe(200);
  expect(rows()).toMatchObject([{ post_uri: uri, author_did: did }]);
});

it("GC の検証中に更新された行は削除しない", async () => {
  const startedAt = "2025-01-01T00:00:00.000Z";
  mockFetch.mockResolvedValueOnce(didDocument()).mockImplementationOnce(async () => {
    sql.prepare("UPDATE post_index SET indexed_at = ?").run(startedAt);
    return new Response(null, { status: 404 });
  });
  expect((await sync(context({ ...gc, startedAt }))).status).toBe(200);
  expect(rows()).toMatchObject([{ indexed_at: startedAt }]);
});

it("GC が上限の 320 回で終わらなければ成功しない", async () => {
  mockFetch.mockImplementation(async (_input, init) =>
    Response.json(String(init?.body).includes('"gc"') ? { done: false } : { ...page, done: true }));
  await expect(syncIndex(did)).rejects.toThrow("途中で止まりました");
  expect(mockFetch).toHaveBeenCalledTimes(321);
});

/* ---------- 一時失敗・subrequest 上限・キャッシュ ---------- */

type Target = "did" | "list" | "post" | "thread" | "threadDid";
const owner = "did:web:owner.example";
const ownedThread = `at://${owner}/${NSID_THREAD}/thread`;

function targetOf(input: string): Target {
  const url = new URL(input);
  if (url.pathname.endsWith("listRecords")) return "list";
  if (url.pathname.endsWith("getRecord")) {
    return url.searchParams.get("collection") === NSID_THREAD ? "thread" : "post";
  }
  return url.host === "owner.example" ? "threadDid" : "did";
}

/** すべて正常に応答する PDS。`failing` だけ `fail` の応答に差し替える。 */
function servePds(failing?: Target, fail?: () => Response) {
  mockFetch.mockImplementation(async (input) => {
    const target = targetOf(input);
    if (fail && target === failing) return fail();
    const value = { ...record.value, thread: ownedThread };
    if (target === "list") return Response.json({ records: [{ ...record, value }] });
    if (target === "post") return Response.json({ ...record, value });
    if (target === "thread") {
      return Response.json({ uri: ownedThread, value: { visibility: "public" } });
    }
    return didDocument();
  });
}

const routes = {
  post: () => post(context({ postUri: uri })),
  sync: () => sync(context({ did })),
  gc: () => sync(context(gc)),
};
type Route = keyof typeof routes;

const failures: [string, () => Response][] = [
  ["429", () => new Response(null, { status: 429 })],
  ["503", () => new Response(null, { status: 503 })],
  ["400 の別エラー", () => Response.json({ error: "InvalidRequest" }, { status: 400 })],
  ["400 の JSON 以外", () => new Response("bad", { status: 400 })],
  ["通信の例外", () => { throw new TypeError("offline"); }],
  ["壊れた JSON", () => new Response("<html>")],
  ["中身のない応答", () => Response.json({})],
];
const targets: [Route, Target][] = [
  ["post", "did"], ["post", "post"], ["post", "threadDid"], ["post", "thread"],
  ["sync", "did"], ["sync", "list"], ["sync", "threadDid"], ["sync", "thread"],
  ["gc", "did"], ["gc", "post"], ["gc", "threadDid"], ["gc", "thread"],
];
const malformedThreads: [string, object][] = [
  ["value 欠落", { uri: ownedThread }],
  ["value が null", { uri: ownedThread, value: null }],
  ["value が文字列", { uri: ownedThread, value: "public" }],
  ["value が配列", { uri: ownedThread, value: [] }],
  ["空の value", { uri: ownedThread, value: {} }],
  ["URI 不一致", { uri: ownedThread + "2", value: { visibility: "public" } }],
  ["URI 欠落", { value: { visibility: "private" } }],
  ["未知の visibility", { uri: ownedThread, value: { visibility: "unlisted" } }],
  ["visibility が null", { uri: ownedThread, value: { visibility: null } }],
];
const validPost = { thread: ownedThread, checkpointAt: "2025" };
const malformedPosts: [string, unknown][] = [
  ["value 欠落", undefined],
  ["空の value", {}],
  ["thread 欠落", { ...validPost, thread: undefined }],
  ["thread が空文字", { ...validPost, thread: "" }],
  ["thread が数値", { ...validPost, thread: 1 }],
  ["thread が null", { ...validPost, thread: null }],
  ["thread が at-uri 以外", { ...validPost, thread: "https://example.org" }],
  ["thread が別コレクション", { ...validPost, thread: uri }],
  ["checkpointAt 欠落", { ...validPost, checkpointAt: undefined }],
  ["checkpointAt が空文字", { ...validPost, checkpointAt: "" }],
  ["checkpointAt が数値", { ...validPost, checkpointAt: 1 }],
  ["checkpointAt が null", { ...validPost, checkpointAt: null }],
];
const failureCases = [
  ...targets.flatMap(([route, target]) =>
    failures.map(([name, fail]) => ({ route, target, name, fail }))),
  ...(["post", "sync", "gc"] as const).flatMap((route) =>
    malformedThreads.map(([name, body]) => (
      { route, target: "thread" as Target, name, fail: () => Response.json(body) }))),
  ...malformedPosts.flatMap(([name, value]) => [
    { route: "post" as Route, target: "post" as Target, name, fail: () => Response.json({ uri, value }) },
    { route: "gc" as Route, target: "post" as Target, name, fail: () => Response.json({ uri, value }) },
    {
      route: "sync" as Route,
      target: "list" as Target,
      name,
      fail: () => Response.json({ records: [{ uri, value }] }),
    },
  ]),
];

it.each(failureCases)("$route: $target が $name なら行を変えず 502", async ({ route, target, fail }) => {
  const before = rows();
  servePds(target, fail);
  const response = await routes[route]();
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({
    error: "PDS から情報を取得できませんでした。時間をおいて再度お試しください",
  });
  expect(rows()).toEqual(before);
  expect(state()).toBeUndefined();
  // 失敗を別の PDS への問い合わせでごまかさない
  expect(mockFetch.mock.calls.some(([input]) => input.includes("bsky.social"))).toBe(false);
});

it("DID 文書の 404 はレコードの不在とみなさない", async () => {
  const before = rows();
  for (const target of ["did", "threadDid"] as const) {
    servePds(target, () => new Response(null, { status: 404 }));
    for (const run of Object.values(routes)) expect((await run()).status).toBe(502);
  }
  expect(rows()).toEqual(before);
});

const notFound: [string, () => Response][] = [
  ["404", () => new Response(null, { status: 404 })],
  ["RecordNotFound", () => Response.json({ error: "RecordNotFound" }, { status: 400 })],
];
const goneTargets: [Route, Target][] = [
  ["post", "post"], ["post", "thread"], ["sync", "thread"], ["gc", "post"], ["gc", "thread"],
];
it.each(goneTargets.flatMap(([route, target]) =>
  notFound.map(([name, fail]) => ({ route, target, name, fail })),
))("$route: $target が $name なら行を消す", async ({ route, target, fail }) => {
  servePds(target, fail);
  expect((await routes[route]()).status).toBe(200);
  expect(rows()).toHaveLength(0);
});

it("走査の途中で確認に失敗したら、確認済みの投稿も書かない", async () => {
  const before = rows();
  mockFetch.mockImplementation(async (input) => {
    const target = targetOf(input);
    if (target === "threadDid") return new Response(null, { status: 503 });
    if (target === "thread") return Response.json({ uri: thread, value: { visibility: "public" } });
    if (target !== "list") return didDocument();
    return Response.json({
      records: [record, { uri: uri + "2", cid: "2", value: { ...record.value, thread: ownedThread } }],
    });
  });
  expect((await routes.sync()).status).toBe(502);
  expect(rows()).toEqual(before);
});

/** 投稿 n 件がすべて別所有者の別スレッドに属する PDS。 */
function serveDistinctThreads() {
  const item = (key: string) => ({
    uri: `at://${did}/${NSID_POST}/${key}`,
    cid: key,
    value: { ...record.value, thread: `at://did:web:o${key}.example/${NSID_THREAD}/t` },
  });
  mockFetch.mockImplementation(async (input) => {
    const params = new URL(input).searchParams;
    const target = targetOf(input);
    if (target === "list") {
      const limit = Number(params.get("limit"));
      return Response.json({
        records: Array.from({ length: limit }, (_, i) => item(String(i))),
        cursor: "next",
      });
    }
    if (target === "post") return Response.json(item(params.get("rkey")!));
    if (target === "thread") {
      const threadUri = `at://${params.get("repo")}/${NSID_THREAD}/t`;
      return Response.json({ uri: threadUri, value: { visibility: "public" } });
    }
    return didDocument();
  });
}

it("走査 20 件がすべて別スレッド・別所有者でも外部 fetch は 42 回", async () => {
  serveDistinctThreads();
  expect(await (await routes.sync()).json()).toMatchObject({ scanned: 20, indexed: 20 });
  expect(mockFetch).toHaveBeenCalledTimes(42);
});

it("GC 16 件がすべて別スレッド・別所有者でも外部 fetch は 49 回", async () => {
  for (let i = 0; i < 16; i++) insert(String(i));
  serveDistinctThreads();
  expect(await (await routes.gc()).json()).toMatchObject({ done: false });
  expect(rows().filter((row) => row.indexed_at !== "2024")).toHaveLength(16);
  expect(mockFetch).toHaveBeenCalledTimes(49);
});

it("要求した件数を超えて返す PDS は error にする", async () => {
  servePds("list", () => Response.json({ records: Array(21).fill(record) }));
  expect((await routes.sync()).status).toBe(502);
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it.each(Object.entries(routes))("%s: 同じ DID の解決は 1 リクエストで 1 回だけ", async (_name, run) => {
  insert("another");
  mockFetch.mockImplementation(async (input) => {
    const target = targetOf(input);
    const key = new URL(input).searchParams.get("rkey");
    if (target === "list") return Response.json({ records: [record, { ...record, uri: uri + "2" }] });
    if (target === "post") return Response.json({ ...record, uri: uri.replace(/key$/, key!) });
    if (target === "thread") return Response.json({ uri: thread, value: { visibility: "public" } });
    return didDocument();
  });
  for (const count of [1, 2]) {
    ageRows();
    expect((await run()).status).toBe(200);
    // リクエストをまたいでは使い回さない
    const resolved = mockFetch.mock.calls.filter(([input]) => targetOf(input) === "did");
    expect(resolved).toHaveLength(count);
  }
});

it("インデックス経路はキャッシュせず、OGP 経路は従来どおり 1 時間キャッシュする", async () => {
  servePds();
  for (const run of Object.values(routes)) {
    ageRows();
    expect((await run()).status).toBe(200);
  }
  expect(new Set(mockFetch.mock.calls.map(([input]) => targetOf(input))).size).toBe(5);
  for (const [, init] of mockFetch.mock.calls) expect(init).toEqual({ cache: "no-store" });

  mockFetch.mockClear();
  const origin = "https://trailcast.example";
  const meta = await buildOgpMetaForUrl(new URL(`${origin}/${owner}/thread`), origin);
  expect(meta).toMatchObject({ type: "article" });
  expect(mockFetch).toHaveBeenCalledTimes(3);
  for (const [, init] of mockFetch.mock.calls) {
    expect(init).toEqual({ cf: { cacheEverything: true, cacheTtl: 3600 } });
  }
});

it("OGP 経路は DID を解決できないとき従来どおり bsky.social を見る", async () => {
  servePds("threadDid", () => new Response(null, { status: 503 }));
  const origin = "https://trailcast.example";
  expect(await buildOgpMetaForUrl(new URL(`${origin}/${owner}/thread`), origin)).toBeTruthy();
  expect(mockFetch.mock.calls.some(([input]) =>
    input.startsWith("https://bsky.social/xrpc/com.atproto.repo.getRecord"))).toBe(true);
});
