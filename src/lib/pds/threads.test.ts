import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 実 PDS・インデックスに触れないよう、Agent と OG 生成はすべてモックにする
const putRecord = vi.fn();
const viewer = vi.hoisted(() => ({ did: undefined as string | undefined }));
vi.mock("@/lib/atp-agent", () => ({
  getAgent: () => ({ com: { atproto: { repo: { putRecord } } } }),
  getMyDid: () => "did:plc:me",
  getOptionalAgent: () => (viewer.did ? { did: viewer.did } : null),
}));
vi.mock("@/lib/index-api", () => ({ listIndexedPostRefs: vi.fn() }));
vi.mock("@/lib/pds/repo-read", () => ({
  getRecordViaPds: vi.fn(),
  listAllRecordsViaPds: vi.fn(),
}));
vi.mock("@/lib/pds/og-image", () => ({
  generateAndUploadThreadOgImage: vi.fn(),
}));

import { listIndexedPostRefs } from "@/lib/index-api";
import { listAllRecordsViaPds } from "@/lib/pds/repo-read";
import { listPostsForThread, updateThread } from "@/lib/pds/threads";
import type { ThreadRecord } from "@/lib/types";

const record: ThreadRecord = {
  title: "スレッド",
  visibility: "private",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
};

describe("updateThread", () => {
  beforeEach(() => {
    putRecord.mockReset();
    putRecord.mockResolvedValue({
      data: { uri: "at://did:plc:me/net.shino3.trailcast.thread/t1", cid: "cid-new" },
    });
  });

  it("swapCid を渡すと swapRecord 付きで書く", async () => {
    const res = await updateThread("t1", record, {
      skipOgImage: true,
      swapCid: "cid-old",
    });
    expect(putRecord).toHaveBeenCalledWith({
      repo: "did:plc:me",
      collection: "net.shino3.trailcast.thread",
      rkey: "t1",
      record,
      swapRecord: "cid-old",
    });
    expect(res.cid).toBe("cid-new");
  });

  it("swapCid が無ければ swapRecord を付けない", async () => {
    await updateThread("t1", record, { skipOgImage: true });
    expect(putRecord.mock.calls[0][0]).not.toHaveProperty("swapRecord");
  });
});

describe("listPostsForThread", () => {
  const OWNER = "did:plc:owner";
  const ME = "did:plc:me";
  const THREAD = `at://${OWNER}/net.shino3.trailcast.thread/t1`;

  const post = (did: string, rkey: string, minute = 0, thread = THREAD) => ({
    uri: `at://${did}/net.shino3.trailcast.post/${rkey}`,
    cid: `cid-${rkey}`,
    value: {
      thread,
      checkpointAt: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
    },
  });
  const ref = (did: string, rkey: string) => ({
    post_uri: `at://${did}/net.shino3.trailcast.post/${rkey}`,
    author_did: did,
    cid: `cid-${rkey}`,
    checkpoint_at: "2026-01-01T00:00:00.000Z",
  });
  // 参加者 i は i + 1 件投稿している (番号が大きいほど投稿数が多い)
  const manyRefs = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      Array.from({ length: i + 1 }, (_, n) => ref(`did:plc:p${i}`, `p${i}-${n}`)),
    ).flat();

  let repos: Record<string, ReturnType<typeof post>[]>;
  const readDids = () =>
    vi.mocked(listAllRecordsViaPds).mock.calls.map(([did]) => did);

  beforeEach(() => {
    viewer.did = undefined;
    repos = {};
    vi.mocked(listIndexedPostRefs).mockReset().mockResolvedValue([]);
    vi.mocked(listAllRecordsViaPds)
      .mockReset()
      .mockImplementation(async (did) => (repos[did] ?? []) as never);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["空", []],
    ["到達不能", null],
  ])("インデックスが%sでも、参加者本人の投稿が時系列に並ぶ", async (_, refs) => {
    viewer.did = ME;
    vi.mocked(listIndexedPostRefs).mockResolvedValue(refs);
    repos[OWNER] = [post(OWNER, "o1", 0), post(OWNER, "o2", 20)];
    repos[ME] = [
      post(ME, "m1", 10),
      post(ME, "other", 5, `at://${OWNER}/net.shino3.trailcast.thread/t2`),
    ];

    const posts = await listPostsForThread(THREAD);

    expect(posts.map((p) => p.rkey)).toEqual(["o1", "m1", "o2"]);
    expect(readDids()).toEqual([OWNER, ME]);
  });

  it("参加者が 40 人いても、自分の repo を上限 25 の中で優先して読む", async () => {
    viewer.did = ME;
    // 自分は 1 件だけなので、投稿数順では上限から漏れる
    vi.mocked(listIndexedPostRefs).mockResolvedValue([
      ...manyRefs(40),
      ref(ME, "m1"),
    ]);
    repos[ME] = [post(ME, "m1")];

    const posts = await listPostsForThread(THREAD);

    const dids = readDids();
    expect(dids).toHaveLength(25);
    expect(new Set(dids).size).toBe(25);
    expect(dids.slice(0, 3)).toEqual([OWNER, ME, "did:plc:p39"]);
    expect(dids).toContain("did:plc:p17");
    expect(dids).not.toContain("did:plc:p16");
    expect(posts.map((p) => p.rkey)).toEqual(["m1"]);
  });

  it("自分がインデックスに載っていても、自分の repo は 1 回だけ読む", async () => {
    viewer.did = ME;
    vi.mocked(listIndexedPostRefs).mockResolvedValue([
      ref("did:plc:p0", "p0-0"),
      ref(ME, "m1"),
    ]);

    await listPostsForThread(THREAD);

    expect(readDids()).toEqual([OWNER, ME, "did:plc:p0"]);
  });

  it.each([
    ["未ログイン", undefined],
    ["所有者自身", OWNER],
  ])("%sでは読む repo の数が増えない", async (_, did) => {
    viewer.did = did;
    await listPostsForThread(THREAD);
    expect(readDids()).toEqual([OWNER]);

    vi.mocked(listAllRecordsViaPds).mockClear();
    vi.mocked(listIndexedPostRefs).mockResolvedValue([
      ref(OWNER, "o1"),
      ref("did:plc:p0", "p0-0"),
    ]);
    await listPostsForThread(THREAD);
    expect(readDids()).toEqual([OWNER, "did:plc:p0"]);

    vi.mocked(listAllRecordsViaPds).mockClear();
    vi.mocked(listIndexedPostRefs).mockResolvedValue(manyRefs(40));
    await listPostsForThread(THREAD);
    expect(readDids()).toHaveLength(25);
  });

  it("同じ uri の投稿は 1 件だけになる", async () => {
    viewer.did = ME;
    // handle 形式の author など、別の DID 扱いで同じ repo を読んだ状態
    vi.mocked(listIndexedPostRefs).mockResolvedValue([ref("me.example", "m1")]);
    repos[ME] = [post(ME, "m1", 0), post(ME, "m2", 10)];
    repos["me.example"] = repos[ME];

    const posts = await listPostsForThread(THREAD);

    expect(posts.map((p) => p.rkey)).toEqual(["m1", "m2"]);
  });

  it("自分の repo を読めなくても、所有者の投稿は表示する", async () => {
    viewer.did = ME;
    vi.mocked(listAllRecordsViaPds).mockImplementation(async (did) => {
      if (did === ME) throw new Error("PDS down");
      return [post(OWNER, "o1")] as never;
    });

    const posts = await listPostsForThread(THREAD);

    expect(posts.map((p) => p.rkey)).toEqual(["o1"]);
  });
});
