/**
 * Public スレッドの投稿集約インデックス (#14) の共通処理。
 *
 * 設計上の原則:
 *   - 正本は各ユーザーの PDS。D1 は at-uri の紐付けを持つ導出キャッシュで、
 *     全消ししても各ユーザーの sync で完全に再構築できる。
 *   - クライアントは「この at-uri を見て」と伝えるだけ。行を作る前に必ず
 *     Worker 側が PDS に getRecord して実在と thread フィールドを検証するので、
 *     クライアント認証なしでも嘘の紐付けを書き込めない。
 *   - インデックス対象は Public スレッドのみ。Private は単一 repo で完結し
 *     PDS 直読みで足りるため D1 に載せない。
 */

import {
  NSID_POST,
  NSID_THREAD,
  getIndexRecord,
  indexError,
  parseAtUri,
  readTextWithin,
  type PdsCache,
  type PostRecord,
  type RepoRecord,
  type ThreadRecord,
} from "./_atproto";
import type { D1Database, PagesFunctionContext } from "./_types";

export type VerifyOutcome =
  /** Public スレッドの実在する post。インデックスに載せる */
  | { status: "indexed"; row: PostIndexRow }
  /** PDS 上に無い。インデックスから消す */
  | { status: "gone" }
  /** 実在するがインデックス対象外 (Private スレッド等)。載せず、あれば消す */
  | { status: "skipped"; reason: string }
  /** 一時的な失敗。行はいじらない */
  | { status: "error"; reason: string };

export interface PostIndexRow {
  post_uri: string;
  thread_uri: string;
  author_did: string;
  cid: string;
  checkpoint_at: string;
}

/**
 * 1 リクエストの間だけ使い回す確認結果 (外部 subrequest の節約)。
 * error は残さない。
 */
export interface VerifyCache {
  pds: PdsCache;
  /** スレッド URI → visibility。存在しないスレッドは null */
  visibility: Map<string, string | null>;
}

export function createVerifyCache(): VerifyCache {
  return { pds: new Map(), visibility: new Map() };
}

/**
 * post の at-uri が本当に存在し、Public スレッドに紐づいているかを PDS で確認する。
 */
export async function verifyPostUri(
  postUri: string,
  cache: VerifyCache,
): Promise<VerifyOutcome> {
  const parts = parseAtUri(postUri);
  if (!parts) return { status: "error", reason: "投稿 URI が不正です" };
  if (parts.collection !== NSID_POST) {
    return { status: "error", reason: "投稿 URI が不正です" };
  }

  const result = await getIndexRecord<PostRecord>(
    parts.repo,
    NSID_POST,
    parts.rkey,
    cache.pds,
  );
  if (result.status === "error") return result;
  if (result.status === "notFound") return { status: "gone" };
  return verifyPostValue(result.record, parts.repo, cache);
}

/**
 * 既に手元にある post レコードを検証する (sync で listRecords した直後など、
 * getRecord をやり直さずに済むケース用)。
 */
export async function verifyPostValue(
  record: RepoRecord<PostRecord>,
  authorDid: string,
  cache: VerifyCache,
): Promise<VerifyOutcome> {
  const threadUri = record.value?.thread;
  const checkpointAt = record.value?.checkpointAt;
  // 必須項目が不正な応答は「対象外」と判断できる材料にならないので、行を変えない
  const threadParts = parseAtUri(threadUri);
  if (!threadParts || threadParts.collection !== NSID_THREAD) {
    return indexError(record.uri, "投稿の thread が不正です");
  }
  if (typeof checkpointAt !== "string" || !checkpointAt) {
    return indexError(record.uri, "投稿の checkpointAt が不正です");
  }

  let visibility = cache.visibility.get(threadUri);
  if (visibility === undefined) {
    const thread = await getIndexRecord<ThreadRecord>(
      threadParts.repo,
      NSID_THREAD,
      threadParts.rkey,
      cache.pds,
    );
    if (thread.status === "error") return thread;
    if (thread.status === "found") {
      visibility = thread.record.value.visibility;
      if (visibility !== "public" && visibility !== "private") {
        return indexError(threadUri, "スレッドの visibility が不正です");
      }
    } else {
      visibility = null;
    }
    cache.visibility.set(threadUri, visibility);
  }
  if (visibility === null) {
    return { status: "skipped", reason: "スレッドが存在しない" };
  }
  if (visibility !== "public") {
    return { status: "skipped", reason: "Private スレッドは対象外" };
  }

  return {
    status: "indexed",
    row: {
      post_uri: record.uri,
      thread_uri: threadUri,
      author_did: authorDid,
      cid: record.cid,
      checkpoint_at: checkpointAt,
    },
  };
}

/* ---------- D1 アクセス ---------- */

export function upsertStatement(db: D1Database, row: PostIndexRow, indexedAt: string) {
  return db
    .prepare(
      `INSERT INTO post_index
         (post_uri, thread_uri, author_did, cid, checkpoint_at, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(post_uri) DO UPDATE SET
         thread_uri    = excluded.thread_uri,
         author_did    = excluded.author_did,
         cid           = excluded.cid,
         checkpoint_at = excluded.checkpoint_at,
         indexed_at    = excluded.indexed_at`,
    )
    .bind(
      row.post_uri,
      row.thread_uri,
      row.author_did,
      row.cid,
      row.checkpoint_at,
      indexedAt,
    );
}

export function deleteStatement(db: D1Database, postUri: string) {
  return db.prepare("DELETE FROM post_index WHERE post_uri = ?").bind(postUri);
}

/* ---------- HTTP ヘルパー ---------- */

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  // Tauri の WebView など別 origin からも叩けるようにする
  "access-control-allow-origin": "*",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export function errorJson(message: string, status: number): Response {
  return json({ error: message }, status);
}

/** DB バインディング未設定 (D1 未作成 / ローカル未初期化) を 503 で返す */
export function requireDb(env: { DB?: D1Database }): D1Database | Response {
  if (!env.DB) {
    return errorJson(
      "D1 バインディング DB が未設定です。wrangler.toml の database_id を確認してください",
      503,
    );
  }
  return env.DB;
}

export function preflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type",
      "access-control-max-age": "86400",
    },
  });
}

/**
 * D1 アクセスの例外を JSON エラーに変換する。
 *
 * 素で throw すると Cloudflare は `error code: 1101` (Worker threw exception)
 * という本文だけを返し、原因が分からない。実際、本番 D1 にスキーマを流し忘れた
 * ときに 1101 しか出ず切り分けに時間がかかったので、少なくとも「何が起きたか」
 * は呼び出し側に伝える。
 */
export async function withDbErrors(
  handler: () => Promise<Response>,
): Promise<Response> {
  try {
    return await handler();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/no such table|no such column/i.test(message)) {
      return errorJson(
        `D1 のスキーマが未適用です。db/schema.sql を実行してください (${message})`,
        500,
      );
    }
    console.error("[index] D1 error", message);
    return errorJson(`D1 エラー: ${message}`, 500);
  }
}

/**
 * 本番の別名ホスト。WAF のレート制限は独自ドメインにしか掛からないため、
 * ここへの直接の POST は受け付けない。プレビューや dev は対象外。
 */
const BLOCKED_POST_HOST = "trailcast.pages.dev";
const POST_BODY_MAX_BYTES = 4 * 1024;

/** POST 共通の前処理。宛先ホスト・DB・本文を確かめてから handler に渡す。 */
export function withIndexPost(
  { request, env }: PagesFunctionContext,
  handler: (db: D1Database, body: Record<string, unknown> | null) => Promise<Response>,
): Promise<Response> {
  return withDbErrors(async () => {
    if (new URL(request.url).hostname === BLOCKED_POST_HOST) {
      return errorJson("このホストでは受け付けていません。trailcast.shino3.net からお試しください", 403);
    }
    const db = requireDb(env);
    if (db instanceof Response) return db;

    let body: Record<string, unknown> | null;
    try {
      const text = await readTextWithin(request, POST_BODY_MAX_BYTES);
      if (text === null) return errorJson("リクエストが大きすぎます", 413);
      body = JSON.parse(text);
    } catch {
      return errorJson("JSON ボディを読めませんでした", 400);
    }
    return handler(db, body);
  });
}
