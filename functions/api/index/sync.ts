/**
 * POST /api/index/sync  { "did": "did:...", "cursor"?: string, "startedAt"?: string }
 *
 * 指定 repo の post を 1 ページ (20 件) 走査して、Public スレッドのものを
 * インデックスに upsert する (#14 の方式 C)。Worker の subrequest 上限を避けるため
 * 1 リクエスト = 1 ページとし、`cursor` が返る限りクライアントが呼び直す。
 * これがそのまま設定画面の進捗表示になる。
 *
 * 走査後に { did, phase: "gc", startedAt } で古い行を個別に再確認する。
 */

import { NSID_POST, isIndexDid, parseAtUri, listIndexRecords, type PostRecord } from "../../_atproto";
import {
  createVerifyCache,
  deleteStatement,
  errorJson,
  json,
  preflight,
  requireDb,
  withDbErrors,
  upsertStatement,
  verifyPostValue,
  verifyPostUri,
} from "../../_index-db";
import type { D1Database, D1PreparedStatement, PagesFunctionContext } from "../../_types";

// 無料枠の外部 subrequest は 1 実行 50 回まで。全件が別スレッド・別所有者でも収める。
// 走査: 著者の DID 1 + listRecords 1 + 20 × (所有者の DID + スレッド) = 42
const PAGE_SIZE = 20;
// GC: 著者の DID 1 + 16 × (投稿 + 所有者の DID + スレッド) = 49
const GC_BATCH_SIZE = 16;

export const onRequestOptions = () => preflight();

export const onRequestPost = (ctx: PagesFunctionContext): Promise<Response> =>
  withDbErrors(() => handleSync(ctx));

async function handleSync(ctx: PagesFunctionContext): Promise<Response> {
  const db = requireDb(ctx.env);
  if (db instanceof Response) return db;

  let body: { phase?: unknown; did?: unknown; cursor?: unknown; startedAt?: unknown };
  try {
    body = (await ctx.request.json()) as typeof body;
  } catch {
    return errorJson("JSON ボディを読めませんでした", 400);
  }

  const did = body?.did;
  if (!isIndexDid(did)) {
    return errorJson("did が必要です", 400);
  }
  const cursor = typeof body.cursor === "string" ? body.cursor : undefined;
  const gc = body.phase === "gc";
  const now = Date.now();
  let startedAt = new Date(now).toISOString();
  if (gc || cursor) {
    const time = typeof body.startedAt === "string" ? Date.parse(body.startedAt) : NaN;
    if (!Number.isFinite(time)) return errorJson("startedAt が不正です", 400);
    startedAt = new Date(Math.min(time, now)).toISOString();
  }
  if (gc) return collectGarbage(db, did, startedAt);

  const cache = createVerifyCache();
  const page = await listIndexRecords<PostRecord>(
    did,
    NSID_POST,
    { limit: PAGE_SIZE, cursor },
    cache.pds,
  );
  if (page.status === "error") return errorJson(page.reason, 502);

  const indexedAt = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  let indexed = 0;
  let skipped = 0;

  // GC と同じく、1 件でも確認できなければこのページを丸ごと保留する。
  for (const record of page.records) {
    const parts = parseAtUri(record.uri);
    if (parts?.repo !== did || parts.collection !== NSID_POST) continue;
    const outcome = await verifyPostValue(record, did, cache);
    if (outcome.status === "error") return errorJson(outcome.reason, 502);
    if (outcome.status === "indexed") {
      statements.push(upsertStatement(db, outcome.row, indexedAt));
      indexed++;
    } else if (outcome.status === "skipped") {
      // Private スレッド等。既存行が残っていれば落とす
      statements.push(deleteStatement(db, record.uri));
      skipped++;
    }
  }

  if (statements.length > 0) await db.batch(statements);

  return json({
    did,
    done: !page.cursor || page.records.length === 0,
    scanned: page.records.length,
    indexed,
    skipped,
    cursor: page.cursor,
    startedAt,
  });
}

async function collectGarbage(db: D1Database, did: string, startedAt: string) {
  const stale = db.prepare(
    `SELECT post_uri FROM post_index WHERE author_did = ? AND indexed_at < ?
     ORDER BY indexed_at LIMIT ?`,
  ).bind(did, startedAt, GC_BATCH_SIZE);
  const { results } = await stale.all<{ post_uri: string }>();
  const cache = createVerifyCache();
  const statements: D1PreparedStatement[] = [];

  // 全件の確認が済むまで書き込まず、エラー時にはこのバッチを丸ごと保留する。
  for (const { post_uri } of results) {
    if (parseAtUri(post_uri)?.repo !== did) {
      return errorJson("投稿 URI と著者が一致しません", 502);
    }
    const outcome = await verifyPostUri(post_uri, cache);
    if (outcome.status === "error") return errorJson(outcome.reason, 502);
    statements.push(
      outcome.status === "indexed"
        ? upsertStatement(db, outcome.row, new Date().toISOString())
        : db.prepare("DELETE FROM post_index WHERE post_uri = ? AND indexed_at < ?")
            .bind(post_uri, startedAt),
    );
  }
  if (statements.length) await db.batch(statements);
  if (await stale.first()) return json({ did, done: false });

  const row = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM post_index WHERE author_did = ?",
    )
    .bind(did)
    .first<{ n: number }>();
  const postCount = row?.n ?? 0;

  await db
    .prepare(
      `INSERT INTO sync_state (author_did, last_synced_at, post_count)
       VALUES (?, ?, ?)
       ON CONFLICT(author_did) DO UPDATE SET
         last_synced_at = MAX(sync_state.last_synced_at, excluded.last_synced_at),
         post_count     = excluded.post_count`,
    )
    .bind(did, startedAt, postCount)
    .run();

  return json({ did, done: true, postCount });
}
