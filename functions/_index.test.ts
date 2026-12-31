import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { syncIndex } from "@/lib/index-api";
import { NSID_POST, NSID_THREAD, parseAtUri } from "./_atproto";
import type { D1Database, D1PreparedStatement } from "./_types";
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
const rows = () => sql.prepare("SELECT * FROM post_index").all();
const state = () => sql.prepare("SELECT * FROM sync_state").get();
const mockFetch = vi.fn(async (input: string) => {
  const url = new URL(input);
  if (url.pathname.endsWith("listRecords")) return Response.json({ records: [] });
  if (url.searchParams.get("collection") === NSID_THREAD) {
    return Response.json({ uri: thread, value: { visibility: "public" } });
  }
  if (url.pathname.endsWith("getRecord")) return new Response(null, { status: 404 });
  return Response.json({ service: [{ id: "#atproto_pds", serviceEndpoint: "https://pds.example" }] });
});

beforeEach(() => {
  sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("db/schema.sql", "utf8"));
  insert();
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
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
  mockFetch.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json(record));
  expect(await (await sync(context(gc))).json()).toMatchObject({ done: true, postCount: 1 });
  expect(rows()).toMatchObject([{ cid: "new" }]);
});

it("走査後に GC で削除済みの投稿を 20 件ずつ処理し、最後だけ同期状態を更新する", async () => {
  for (let i = 0; i < 20; i++) insert(String(i));
  const { startedAt } = await (await sync(context({ did }))).json();
  expect(rows()).toHaveLength(21);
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
  mockFetch.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(
    Response.json({ records: [record, { ...record, value: {} }] }),
  );
  expect((await sync(context({ did: other }))).status).toBe(200);
  expect(rows()).toEqual(before);
  expect(mockFetch).toHaveBeenCalledTimes(2);
});

it("post と GC は URI 不一致で 502 を返し、行を保持する", async () => {
  const before = rows();
  for (const run of [() => post(context({ postUri: uri })), () => sync(context(gc))]) {
    mockFetch.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(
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
  expect(mockFetch).toHaveBeenCalledTimes(cursor ? 50 : 1);
});

it("GC はスレッドが非公開になった投稿を削除する", async () => {
  mockFetch.mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json(record))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ uri: thread, value: { visibility: "private" } }));
  expect((await sync(context(gc))).status).toBe(200);
  expect(rows()).toHaveLength(0);
});

it("GC 途中の検証エラーでは先行する削除も保留する", async () => {
  insert("another");
  const before = rows();
  mockFetch.mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({}))
    .mockRejectedValueOnce(new Error("offline"));
  expect((await sync(context(gc))).status).toBe(502);
  expect(rows()).toEqual(before);
  expect(state()).toBeUndefined();
});

it("空ページは cursor が返っても終端とする", async () => {
  mockFetch.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(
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
  mockFetch.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json(record));
  expect((await post(context({ postUri: uri }))).status).toBe(200);
  expect(rows()).toMatchObject([{ post_uri: uri, author_did: did }]);
});

it("GC の検証中に更新された行は削除しない", async () => {
  const startedAt = "2025-01-01T00:00:00.000Z";
  mockFetch.mockResolvedValueOnce(Response.json({})).mockImplementationOnce(async () => {
    sql.prepare("UPDATE post_index SET indexed_at = ?").run(startedAt);
    return new Response(null, { status: 404 });
  });
  expect((await sync(context({ ...gc, startedAt }))).status).toBe(200);
  expect(rows()).toMatchObject([{ indexed_at: startedAt }]);
});
