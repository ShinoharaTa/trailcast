/**
 * Cloudflare Pages Functions (Workers) で動かす atproto 読み取りヘルパー。
 *
 * 認証不要で OGP 構築に必要な最小限の情報だけを取りに行く:
 *   - handle → DID 解決 (`com.atproto.identity.resolveHandle`)
 *   - DID → PDS 解決 (DID document)
 *   - 任意 PDS から getRecord
 *   - bsky AppView から getProfile (avatar 等)
 *
 * Workers 環境向けに `fetch` のみで実装し、ブラウザ／Node 専用 API は使わない。
 * クライアント側の `src/lib/pds/*` と機能が重複するが、edge から import すると
 * トランスパイル経路や localStorage 依存などで噛み合わない箇所があるため、
 * functions ツリー内で完結する小さな実装を別に持つ。
 */

const IDENTITY_ENDPOINT = "https://bsky.social";
const APPVIEW_ENDPOINT = "https://public.api.bsky.app";
const DEFAULT_PDS = "https://bsky.social";

export const NSID_THREAD = "net.shino3.trailcast.thread";
export const NSID_POST = "net.shino3.trailcast.post";

export interface BlobRef {
  $type?: string;
  ref?: { $link?: string } | unknown;
  cid?: string;
  mimeType?: string;
  size?: number;
}

export interface ThreadRecord {
  title: string;
  description?: string;
  visibility: "private" | "public";
  coverImage?: BlobRef;
  ogImage?: BlobRef;
  createdAt: string;
  sortOrder?: "asc" | "desc";
}

/** インデックスに必要な post のフィールドだけ (本文・画像は D1 に持たない) */
export interface PostRecord {
  thread: string;
  checkpointAt: string;
}

export interface AtUriParts {
  repo: string;
  collection: string;
  rkey: string;
}

/** 公開ドメイン名か。IP アドレス・内部向けの名前・末尾ドット付きは不可。 */
function isPublicHostname(host: string): boolean {
  const labels = host.split(".");
  // 数値・16 進数の末尾ラベルは URL が IPv4 として解釈し得る。
  return host.length <= 253 && labels.length >= 2 &&
    !/^(localhost|local|internal|[0-9]+|0x[0-9a-f]*)$/.test(labels[labels.length - 1]) &&
    labels.every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function isIndexDid(did: unknown): did is string {
  if (typeof did !== "string") return false;
  if (/^did:plc:[a-z2-7]{24}$/.test(did)) return true;
  return did.startsWith("did:web:") && isPublicHostname(did.slice("did:web:".length));
}

/** `at://<repo>/<collection>/<rkey>` を分解する。形が違えば null。 */
export function parseAtUri(uri: string): AtUriParts | null {
  if (typeof uri !== "string" || !uri.startsWith("at://")) return null;
  const parts = uri.slice("at://".length).split("/");
  if (parts.length !== 3) return null;
  const [repo, collection, rkey] = parts;
  if (!isIndexDid(repo) || !collection) return null;
  if (rkey === "." || rkey === ".." || !/^[A-Za-z0-9._:~-]{1,512}$/.test(rkey)) {
    return null;
  }
  return { repo, collection, rkey };
}

export interface ProfileView {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
  description?: string;
  banner?: string;
}

const FETCH_OPTS: RequestInit = {
  // Cloudflare の edge cache を活用 (CF-Worker は cf プロパティを受け付ける)
  cf: { cacheEverything: true, cacheTtl: 3600 },
} as RequestInit;

function isDid(s: string): boolean {
  return s.startsWith("did:");
}

export function normalizeEndpoint(endpoint: string): string {
  return endpoint.replace(/\/$/, "");
}

/**
 * BlobRef から CID 文字列を抜く。
 */
export function extractBlobCid(blob: BlobRef | undefined | null): string | null {
  if (!blob || typeof blob !== "object") return null;
  const ref = blob.ref;
  if (ref && typeof ref === "object") {
    const link = (ref as { $link?: unknown }).$link;
    if (typeof link === "string" && link.length > 0) return link;
  }
  if (typeof blob.cid === "string" && blob.cid.length > 0) return blob.cid;
  return null;
}

/**
 * handle (foo.bsky.social など) を DID に解決する。
 * すでに DID なら何もしない。
 */
export async function resolveIdentifier(identifier: string): Promise<string> {
  if (isDid(identifier)) return identifier;
  const url = new URL(
    "/xrpc/com.atproto.identity.resolveHandle",
    IDENTITY_ENDPOINT,
  );
  url.searchParams.set("handle", identifier);
  const res = await fetch(url.toString(), FETCH_OPTS);
  if (!res.ok) throw new Error(`resolveHandle failed: ${res.status}`);
  const data = (await res.json()) as { did?: string };
  if (!data.did) throw new Error(`resolveHandle returned no did`);
  return data.did;
}

/** DID document の URL。did:plc → plc.directory、did:web → well-known。 */
function didDocumentUrl(did: string): string | null {
  if (did.startsWith("did:plc:")) return `https://plc.directory/${did}`;
  if (!did.startsWith("did:web:")) return null;
  const [host, ...path] = did.slice("did:web:".length).split(":");
  return path.join("/")
    ? `https://${host}/${path.join("/")}/did.json`
    : `https://${host}/.well-known/did.json`;
}

function findPdsEndpoint(doc: unknown): string | null {
  const { service } = doc as {
    service?: Array<{ id?: string; type?: string; serviceEndpoint?: string }>;
  };
  for (const s of service ?? []) {
    if (typeof s.serviceEndpoint !== "string") continue;
    if (s.type === "AtprotoPersonalDataServer" || s.id === "#atproto_pds") {
      return normalizeEndpoint(s.serviceEndpoint);
    }
  }
  return null;
}

/**
 * DID document を取得して PDS endpoint を返す (OGP 用)。失敗時は DEFAULT_PDS。
 */
export async function resolveDidPds(did: string): Promise<string> {
  const url = didDocumentUrl(did);
  if (!url) return DEFAULT_PDS;
  try {
    const res = await fetch(url, FETCH_OPTS);
    if (!res.ok) return DEFAULT_PDS;
    return findPdsEndpoint(await res.json()) ?? DEFAULT_PDS;
  } catch {
    return DEFAULT_PDS;
  }
}

/**
 * 指定 DID の PDS から `com.atproto.repo.getRecord` で 1 レコード取得 (OGP 用)。
 */
export async function getRecord<T = unknown>(
  did: string,
  collection: string,
  rkey: string,
): Promise<{ uri: string; cid: string; value: T } | null> {
  const pds = await resolveDidPds(did);
  const url = new URL("/xrpc/com.atproto.repo.getRecord", pds);
  url.searchParams.set("repo", did);
  url.searchParams.set("collection", collection);
  url.searchParams.set("rkey", rkey);
  const res = await fetch(url.toString(), FETCH_OPTS);
  if (!res.ok) return null;
  const data = (await res.json()) as {
    uri: string;
    cid?: string;
    value: T;
  };
  return { uri: data.uri, cid: data.cid ?? "", value: data.value };
}

export async function getThreadRecord(
  did: string,
  rkey: string,
): Promise<ThreadRecord | null> {
  const rec = await getRecord<ThreadRecord>(did, NSID_THREAD, rkey);
  return rec?.value ?? null;
}

/**
 * AppView の getProfile を叩いて表示名・avatar 等を返す。失敗時は null。
 */
export async function getProfile(
  didOrHandle: string,
): Promise<ProfileView | null> {
  const url = new URL("/xrpc/app.bsky.actor.getProfile", APPVIEW_ENDPOINT);
  url.searchParams.set("actor", didOrHandle);
  try {
    const res = await fetch(url.toString(), FETCH_OPTS);
    if (!res.ok) return null;
    return (await res.json()) as ProfileView;
  } catch {
    return null;
  }
}

/**
 * PDS URL + DID + CID から com.atproto.sync.getBlob URL を組み立てる。
 */
export async function buildBlobUrl(
  did: string,
  cid: string,
): Promise<string> {
  const pds = await resolveDidPds(did);
  return `${normalizeEndpoint(pds)}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(
    did,
  )}&cid=${encodeURIComponent(cid)}`;
}

/* ---------- インデックス検証用 ----------
 *
 * 行の登録・削除を判定するため、OGP 用と違って応答をキャッシュせず、
 * 「レコードが無い」と「確認できなかった」を区別して返す。
 */

const INDEX_FETCH_TIMEOUT_MS = 5000;
const INDEX_RESPONSE_MAX_BYTES = 2 * 1024 * 1024;

/** DID → PDS endpoint。1 リクエストの間だけ使い回す。 */
export type PdsCache = Map<string, string>;

export interface RepoRecord<T> {
  uri: string;
  cid: string;
  value: T;
}

export type IndexRecordResult<T> =
  | { status: "found"; record: RepoRecord<T> }
  | { status: "notFound" }
  | { status: "error"; reason: string };

export type IndexRecordsResult<T> =
  | { status: "found"; records: RepoRecord<T>[]; cursor?: string }
  | { status: "error"; reason: string };

/** 設定画面にそのまま出る文言。英語の例外も混ざる原因の詳細は、ログにだけ残す。 */
const INDEX_ERROR_REASON =
  "PDS から情報を取得できませんでした。時間をおいて再度お試しください";

export function indexError(uri: string, cause: unknown): { status: "error"; reason: string } {
  const message = cause instanceof Error ? cause.message : String(cause);
  console.error("[index] PDS error", uri, message);
  return { status: "error", reason: INDEX_ERROR_REASON };
}

/**
 * 本文を文字列で読む。`maxBytes` を超えたら読み取りを打ち切って null を返す。
 * Content-Length は無いことも偽られることもあるので、実際のバイト数でも確かめる。
 */
export async function readTextWithin(
  message: Request | Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string | null> {
  const { body } = message;
  if (!body) return "";
  if (Number(message.headers.get("content-length")) > maxBytes) {
    void body.cancel().catch(() => {});
    return null;
  }

  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel);
  try {
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      // 中断による cancel も done になるので、途中までの本文を完了扱いにしない
      signal?.throwIfAborted();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > maxBytes) {
        cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

interface IndexResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/**
 * インデックス用の外部取得。宛先は利用者の DID document しだいで変わるので、
 * リダイレクトを追わず、本文の読み取りまで含めた時間とサイズを制限する。
 */
async function fetchForIndex(url: string): Promise<IndexResponse> {
  const signal = AbortSignal.timeout(INDEX_FETCH_TIMEOUT_MS);
  const res = await fetch(url, { cache: "no-store", redirect: "manual", signal });
  if (res.status >= 300 && res.status < 400) {
    void res.body?.cancel().catch(() => {});
    throw new Error(`リダイレクトには対応していません (${res.status})`);
  }
  return {
    ok: res.ok,
    status: res.status,
    async json() {
      const text = await readTextWithin(res, INDEX_RESPONSE_MAX_BYTES, signal);
      if (text === null) throw new Error("応答が大きすぎます");
      return JSON.parse(text);
    },
  };
}

/** serviceEndpoint を検証して origin を返す。許可しない宛先は例外にする。 */
function toIndexPdsOrigin(endpoint: string): string {
  // URL は既定ポート (:443) を消すので、ポートとユーザー情報の有無は元の文字列で見る。
  const authority = /^https:\/\/([^/?#\\]+)/i.exec(endpoint)?.[1];
  if (!authority || /[:@]/.test(authority)) throw new Error("PDS の URL が不正です");
  // IPv4 の別表記や大文字は URL が正規化するので、ホスト名は変換後の値で見る。
  const url = new URL(endpoint);
  if (!isPublicHostname(url.hostname)) throw new Error("PDS のホストが不正です");
  return url.origin;
}

/** インデックス用の DID 解決。失敗しても別の PDS へは逃がさず例外にする。 */
async function resolveIndexPds(did: string, cache: PdsCache): Promise<string> {
  const cached = cache.get(did);
  if (cached) return cached;
  const url = didDocumentUrl(did);
  if (!url) throw new Error("未対応の DID です");
  const res = await fetchForIndex(url);
  if (!res.ok) throw new Error(`DID を解決できませんでした (${res.status})`);
  const endpoint = findPdsEndpoint(await res.json());
  if (!endpoint) throw new Error("DID document に PDS がありません");
  const pds = toIndexPdsOrigin(endpoint);
  cache.set(did, pds);
  return pds;
}

/** 404 か、400 の RecordNotFound だけを「レコードが無い」とみなす。 */
async function isRecordNotFound(res: IndexResponse): Promise<boolean> {
  if (res.status === 404) return true;
  if (res.status !== 400) return false;
  const body = (await res.json()) as { error?: unknown } | null;
  return body?.error === "RecordNotFound";
}

/** インデックス検証用の getRecord。例外は投げず error で返す。 */
export async function getIndexRecord<T>(
  did: string,
  collection: string,
  rkey: string,
  cache: PdsCache,
): Promise<IndexRecordResult<T>> {
  const uri = `at://${did}/${collection}/${rkey}`;
  try {
    const pds = await resolveIndexPds(did, cache);
    const url = new URL("/xrpc/com.atproto.repo.getRecord", pds);
    url.searchParams.set("repo", did);
    url.searchParams.set("collection", collection);
    url.searchParams.set("rkey", rkey);
    const res = await fetchForIndex(url.toString());
    if (!res.ok) {
      if (await isRecordNotFound(res)) return { status: "notFound" };
      throw new Error(`PDS の応答が ${res.status} でした`);
    }
    const data = (await res.json()) as { uri: string; cid?: string; value: T };
    if (data.uri !== uri) throw new Error("PDS の応答の URI が一致しません");
    if (!data.value || typeof data.value !== "object") {
      throw new Error("PDS の応答が不正です");
    }
    return {
      status: "found",
      record: { uri, cid: data.cid ?? "", value: data.value },
    };
  } catch (e) {
    return indexError(uri, e);
  }
}

/**
 * インデックス検証用に `com.atproto.repo.listRecords` を 1 ページ分取得する。
 *
 * Worker は subrequest 数に上限があるので、ここでは全件ループせず 1 ページだけ
 * 返し、ページングは呼び出し側 (= /api/index/sync がクライアントに cursor を
 * 返す) に任せる。同じ理由で、limit を超える件数を返す PDS は error にする。
 */
export async function listIndexRecords<T>(
  did: string,
  collection: string,
  opts: { limit: number; cursor?: string },
  cache: PdsCache,
): Promise<IndexRecordsResult<T>> {
  try {
    const pds = await resolveIndexPds(did, cache);
    const url = new URL("/xrpc/com.atproto.repo.listRecords", pds);
    url.searchParams.set("repo", did);
    url.searchParams.set("collection", collection);
    url.searchParams.set("limit", String(opts.limit));
    if (opts.cursor) url.searchParams.set("cursor", opts.cursor);
    const res = await fetchForIndex(url.toString());
    if (!res.ok) throw new Error(`PDS の応答が ${res.status} でした`);
    const data = (await res.json()) as {
      records: Array<{ uri: string; cid?: string; value: T }>;
      cursor?: string;
    };
    if (!Array.isArray(data.records) || data.records.length > opts.limit) {
      throw new Error("PDS の応答が不正です");
    }
    return {
      status: "found",
      records: data.records.map((r) => ({
        uri: r.uri,
        cid: r.cid ?? "",
        value: r.value,
      })),
      cursor: data.cursor,
    };
  } catch (e) {
    return indexError(`at://${did}/${collection}`, e);
  }
}
