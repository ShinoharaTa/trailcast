// api-mock.ts 用の謎解き記録データ (UX レビュー撮影用)。
//
// 記録項目 (fields) を持つスレッドを、投稿 0 件 / 5 件 / 80 件の 3 つ用意する。
// 投稿は seed 固定の LCG で決定的に生成するので、撮り直しても同じ画面になる。
//
//   /{MOCK_DID}/3mocknazo000  投稿 0 件
//   /{MOCK_DID}/3mocknazo005  投稿 5 件 (全項目入り)
//   /{MOCK_DID}/3mocknazo080  投稿 80 件 (2025-01〜2026-11、1 割は項目未設定)

import {
  NSID_THREAD,
  buildAtUri,
  type FieldDef,
  type FieldOption,
  type FieldValue,
  type PostRecord,
  type TagEntry,
  type ThreadRecord,
} from "@/lib/types";

export const NAZO_THREAD_RKEYS = {
  empty: "3mocknazo000",
  few: "3mocknazo005",
  many: "3mocknazo080",
} as const;

function options(prefix: string, labels: string[]): FieldOption[] {
  return labels.map((label, i) => ({
    id: `${prefix}${String(i + 1).padStart(2, "0")}`,
    label,
  }));
}

const ORGANIZERS = options("org", [
  "ナゾ工房A",
  "パズル座",
  "謎屋ひらめき堂",
  "からくり商会",
  "暗号倶楽部",
  "迷宮社中",
  "ヒント無用団",
  "なぞなぞ製作所",
  "夜更けの謎研",
  "解読舎",
  "トリック座敷",
  "謎めぐり舎",
  "鍵屋はぐるま",
  "アナグラム企画",
  "星読み謎会",
]);

const VENUES = options("ven", [
  "架空ホール北口",
  "みなと謎ビル 3F",
  "旧市街ルーム",
  "かもめ公会堂",
  "さくら台アジト",
  "青葉通りスタジオ",
  "時計塔前ホール",
  "ほたる町倉庫",
  "西が丘ルーム A",
  "西が丘ルーム B",
  "つばめ坂会館",
  "月見野公園一帯",
  "白砂商店街",
  "川辺の古民家",
  "駅前謎カフェ",
  "葉月ミュージアム",
  "こがね市街地",
  "オンライン",
  "自宅",
  "山あい温泉郷",
]);

const FORMATS = options("fmt", [
  "ホール",
  "ルーム",
  "周遊",
  "リモート",
  "持ち帰り",
]);

const RESULTS = options("res", ["成功", "失敗"]);

const F = {
  organizer: "f_org",
  venue: "f_venue",
  format: "f_format",
  result: "f_result",
  people: "f_people",
  time: "f_time",
  rating: "f_rating",
} as const;

const nazoFieldDefs: FieldDef[] = [
  { id: F.organizer, label: "主催", type: "select", options: ORGANIZERS },
  { id: F.venue, label: "会場", type: "select", options: VENUES },
  { id: F.format, label: "形式", type: "select", options: FORMATS },
  { id: F.result, label: "結果", type: "select", options: RESULTS },
  { id: F.people, label: "人数", type: "number", unit: "人", scale: 0 },
  { id: F.time, label: "所要時間", type: "duration" },
  { id: F.rating, label: "満足度", type: "number", scale: 0 },
];

const GENRES = ["推理", "ひらめき", "ストーリー", "体験型"];
const COMPANIONS = ["ソロ", "友人と", "家族と"];

const nazoTagGroups = [
  { label: "ジャンル", tags: GENRES },
  { label: "同行", tags: COMPANIONS },
];

function nazoThread(
  title: string,
  createdAt: string,
  updatedAt?: string,
): ThreadRecord {
  return {
    title,
    description: "参加した謎解き公演の記録。主催・会場・結果・所要時間を残す。",
    visibility: "public",
    createdAt,
    ...(updatedAt ? { updatedAt } : {}),
    tagGroups: nazoTagGroups,
    fields: nazoFieldDefs,
  };
}

/** seed 固定の LCG (Numerical Recipes の定数)。0 以上 1 未満を返す */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function pick<T>(rand: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rand() * arr.length)];
}

function intBetween(rand: () => number, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1));
}

/** 形式ごとの所要時間 (分) の幅 */
const MINUTES_BY_FORMAT: Record<string, [number, number]> = {
  ホール: [60, 90],
  ルーム: [45, 75],
  周遊: [120, 300],
  リモート: [60, 120],
  持ち帰り: [90, 600],
};

const REMARKS = [
  "最後の一問で全員固まった。",
  "導入の演出がよかった。",
  "ヒントを 2 回使った。",
  "メモ用紙が足りなくなった。",
  "大謎の仕掛けに鳥肌。",
  "チームの分担がうまくはまった。",
  "序盤で時間を使いすぎた。",
  "物販のパンフも買った。",
];

const LONG_REMARK =
  "開始直後は小謎がテンポよく解けて余裕だと思っていたが、中盤の資料の読み込みで完全に詰まった。地図と冊子を突き合わせる発想に気付いたのは残り 10 分を切ってから。最後は全員で声を出しながら答えを組み立て、ぎりぎりで提出できた。解説で伏線が全部回収されていく流れが気持ちよく、もう一度最初から遊びたくなる公演だった。";

interface GeneratedPost {
  rkey: string;
  value: PostRecord;
}

function generatePost(
  rand: () => number,
  threadUri: string,
  rkey: string,
  checkpointAt: string,
  opts: { withFields: boolean; long: boolean },
): GeneratedPost {
  const org = pick(rand, ORGANIZERS);
  const format = pick(rand, FORMATS);
  // リモート・持ち帰りは会場をオンライン / 自宅に寄せる
  const venue =
    format.label === "リモート"
      ? VENUES.find((v) => v.label === "オンライン")!
      : format.label === "持ち帰り"
        ? VENUES.find((v) => v.label === "自宅")!
        : pick(
            rand,
            VENUES.filter((v) => v.label !== "オンライン" && v.label !== "自宅"),
          );
  const success = rand() < 0.6;
  const result = success ? RESULTS[0] : RESULTS[1];
  const people =
    format.label === "持ち帰り" ? intBetween(rand, 1, 2) : intBetween(rand, 1, 6);
  const [minM, maxM] = MINUTES_BY_FORMAT[format.label];
  const seconds = intBetween(rand, minM, maxM) * 60 + intBetween(rand, 0, 59);
  const rating = success ? intBetween(rand, 3, 5) : intBetween(rand, 1, 4);

  const genres = [pick(rand, GENRES)];
  if (rand() < 0.3) {
    const second = pick(rand, GENRES);
    if (!genres.includes(second)) genres.push(second);
  }
  const companion =
    people === 1 ? "ソロ" : pick(rand, COMPANIONS.filter((c) => c !== "ソロ"));

  const head = `${venue.label}で${org.label}の${format.label}公演。${result.label}。`;
  const text = opts.long ? `${head}${LONG_REMARK}` : `${head}${pick(rand, REMARKS)}`;

  const fields: FieldValue[] = [
    { $type: "net.shino3.trailcast.post#selectValue", field: F.organizer, options: [org.id] },
    { $type: "net.shino3.trailcast.post#selectValue", field: F.venue, options: [venue.id] },
    { $type: "net.shino3.trailcast.post#selectValue", field: F.format, options: [format.id] },
    { $type: "net.shino3.trailcast.post#selectValue", field: F.result, options: [result.id] },
    { $type: "net.shino3.trailcast.post#numberValue", field: F.people, value: String(people) },
    { $type: "net.shino3.trailcast.post#durationValue", field: F.time, seconds },
    { $type: "net.shino3.trailcast.post#numberValue", field: F.rating, value: String(rating) },
  ];

  return {
    rkey,
    value: {
      thread: threadUri,
      text,
      tags: [...genres, companion],
      ...(opts.withFields ? { fields } : {}),
      checkpointAt,
      createdAt: checkpointAt,
    },
  };
}

/** 2025-01-01〜2026-11-30 に 80 件を散らす (間隔に揺らぎを入れる) */
function generateManyPosts(threadUri: string): GeneratedPost[] {
  const rand = lcg(20250101);
  const start = Date.UTC(2025, 0, 1);
  const end = Date.UTC(2026, 10, 30);
  const count = 80;
  const step = (end - start) / count;
  const posts: GeneratedPost[] = [];
  for (let i = 0; i < count; i++) {
    const day = start + step * i + rand() * step * 0.8;
    const d = new Date(day);
    // 日中 (JST 10〜21 時 = UTC 1〜12 時) に寄せる
    d.setUTCHours(intBetween(rand, 1, 12), pick(rand, [0, 15, 30, 45]), 0, 0);
    posts.push(
      generatePost(
        rand,
        threadUri,
        `3mocknazo080p${String(i + 1).padStart(2, "0")}`,
        d.toISOString(),
        // 1 割は項目未設定、数件は本文を長くする
        { withFields: i % 10 !== 7, long: i % 17 === 4 },
      ),
    );
  }
  return posts;
}

function generateFewPosts(threadUri: string): GeneratedPost[] {
  const rand = lcg(42);
  const dates = [
    "2026-09-06T04:00:00.000Z",
    "2026-09-20T06:30:00.000Z",
    "2026-10-04T02:00:00.000Z",
    "2026-10-25T08:15:00.000Z",
    "2026-11-15T05:45:00.000Z",
  ];
  return dates.map((at, i) =>
    generatePost(rand, threadUri, `3mocknazo005p${String(i + 1).padStart(2, "0")}`, at, {
      withFields: true,
      long: i === 2,
    }),
  );
}

export interface NazoMock {
  threads: Array<{ rkey: string; value: ThreadRecord }>;
  posts: GeneratedPost[];
}

/** did は api-mock.ts の MOCK_DID (循環 import を避けるため引数で受ける) */
export function buildNazoMock(did: string): NazoMock {
  const uri = (rkey: string) => buildAtUri(did, NSID_THREAD, rkey);
  const few = generateFewPosts(uri(NAZO_THREAD_RKEYS.few));
  const many = generateManyPosts(uri(NAZO_THREAD_RKEYS.many));
  return {
    threads: [
      {
        rkey: NAZO_THREAD_RKEYS.empty,
        value: nazoThread("ナゾトキ記録（空）", "2026-11-20T03:00:00.000Z"),
      },
      {
        rkey: NAZO_THREAD_RKEYS.few,
        value: nazoThread(
          "ナゾトキ記録（少数）",
          "2026-09-01T03:00:00.000Z",
          few[few.length - 1].value.checkpointAt,
        ),
      },
      {
        rkey: NAZO_THREAD_RKEYS.many,
        value: nazoThread(
          "ナゾトキ記録",
          "2024-12-28T03:00:00.000Z",
          many[many.length - 1].value.checkpointAt,
        ),
      },
    ],
    posts: [...few, ...many],
  };
}

/** タグ辞書に足す謎解き系のタグ */
export const nazoTagEntries: TagEntry[] = [
  { tag: "推理", count: 24, lastUsedAt: "2026-11-15T05:45:00.000Z" },
  { tag: "ひらめき", count: 21, lastUsedAt: "2026-11-02T06:00:00.000Z" },
  { tag: "ストーリー", count: 18, lastUsedAt: "2026-10-25T08:15:00.000Z" },
  { tag: "体験型", count: 12, lastUsedAt: "2026-10-04T02:00:00.000Z" },
  { tag: "友人と", count: 30, lastUsedAt: "2026-11-15T05:45:00.000Z" },
  { tag: "ソロ", count: 15, lastUsedAt: "2026-10-12T04:00:00.000Z" },
];
