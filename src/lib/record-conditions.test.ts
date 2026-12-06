import { describe, expect, it } from "vitest";
import {
  clearConditions,
  filterConditions,
  fitChipCount,
  foldFilterChips,
  periodChips,
  relaxSuggestions,
  removeCondition,
  type FilterCondition,
} from "@/lib/record-conditions";
import { EMPTY_RECORD_FILTER, type PostLike, type RecordFilter } from "@/lib/record";
import { FIELD_UNSET, type FieldFilterChip } from "@/lib/fields";
import type { FieldDef, FieldValue } from "@/lib/types";

const select = (field: string, options: string[]): FieldValue => ({
  $type: "net.shino3.trailcast.post#selectValue",
  field,
  options,
});
const num = (field: string, value: string): FieldValue => ({
  $type: "net.shino3.trailcast.post#numberValue",
  field,
  value,
});

const org: FieldDef = {
  id: "org",
  label: "主催",
  type: "select",
  options: [
    { id: "a", label: "パズル座" },
    { id: "b", label: "謎屋" },
  ],
};
const result: FieldDef = {
  id: "res",
  label: "結果",
  type: "select",
  options: [
    { id: "ok", label: "成功" },
    { id: "ng", label: "失敗" },
  ],
};
const people: FieldDef = { id: "ppl", label: "人数", type: "number", unit: "人" };
const defs = [org, result, people];

const tagNames = new Map([
  ["home", "自宅"],
  ["night", "夜"],
]);

const f = (p: Partial<RecordFilter>): RecordFilter => ({
  ...EMPTY_RECORD_FILTER,
  ...p,
});

const at = "2026-06-01T10:00:00+09:00";
const post = (p: Partial<PostLike>): PostLike => ({ checkpointAt: at, ...p });

describe("filterConditions", () => {
  const full = f({
    query: "  大謎 ",
    fields: { res: ["ng", "ok"], org: [FIELD_UNSET, "b", "zz"] },
    ranges: { ppl: { min: "3", max: "" } },
    tags: ["night", "gone"],
    unrecorded: true,
  });

  it("検索語 → 項目 (定義順・選択肢は定義順・未設定は最後) → 範囲 → タグ → 未記録", () => {
    expect(filterConditions(full, defs, tagNames).map((c) => c.label)).toEqual([
      "“大謎”",
      "主催 謎屋",
      "主催 zz",
      "主催 未設定",
      "結果 成功",
      "結果 失敗",
      "人数 3人〜",
      "#夜",
      "#gone",
      "未記録",
    ]);
  });

  it("key は一意", () => {
    const keys = filterConditions(full, defs, tagNames).map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("timeline では検索語と未記録を出さない", () => {
    const kinds = filterConditions(full, defs, tagNames, { timeline: true }).map(
      (c) => c.kind,
    );
    expect(kinds).not.toContain("query");
    expect(kinds).not.toContain("unrecorded");
    expect(kinds).toHaveLength(8);
  });

  it("範囲は「5人〜」「〜5人」「3〜5人」。入力の文字列をそのまま出す", () => {
    const labels = (min: string, max: string) =>
      filterConditions(f({ ranges: { ppl: { min, max } } }), defs, tagNames).map(
        (c) => c.label,
      );
    expect(labels("3", "")).toEqual(["人数 3人〜"]);
    expect(labels("", "5")).toEqual(["人数 〜5人"]);
    expect(labels("2", "04")).toEqual(["人数 2〜04人"]);
  });

  it("定義に無い項目は出さない。空白だけの検索語は出さない", () => {
    expect(
      filterConditions(
        f({ query: "  　", fields: { nope: ["a"] }, ranges: { nope: { min: "1", max: "" } } }),
        defs,
        tagNames,
      ),
    ).toEqual([]);
  });

  it("空の filter は []", () => {
    expect(filterConditions(EMPTY_RECORD_FILTER, defs, tagNames)).toEqual([]);
  });
});

describe("filterConditions の期間", () => {
  const filter = f({ query: "謎", period: "y:2026", fields: { org: ["a"] } });

  it("期間は検索語の次。fieldLabel は「期間」", () => {
    const out = filterConditions(filter, defs, tagNames);
    expect(out.map((c) => c.label)).toEqual([
      "“謎”",
      "期間 2026年",
      "主催 パズル座",
    ]);
    expect(out[1]).toEqual({
      key: "period",
      kind: "period",
      label: "期間 2026年",
      fieldLabel: "期間",
      period: "y:2026",
    });
    expect(
      filterConditions(f({ period: "3m" }), defs, tagNames)[0].label,
    ).toBe("期間 直近3か月");
  });
  it("timeline では出ない", () => {
    expect(
      filterConditions(filter, defs, tagNames, { timeline: true }).map(
        (c) => c.kind,
      ),
    ).toEqual(["option"]);
  });
  it("all では出ない", () => {
    expect(filterConditions(f({ period: "all" }), defs, tagNames)).toEqual([]);
  });
});

describe("removeCondition", () => {
  const base = f({
    query: "謎",
    fields: { org: ["a", "b"], res: ["ok"] },
    ranges: { ppl: { min: "1", max: "4" } },
    tags: ["home", "night"],
    unrecorded: true,
  });
  const find = (kind: string, label: string): FilterCondition => {
    const c = filterConditions(base, defs, tagNames).find(
      (x) => x.kind === kind && x.label === label,
    );
    if (!c) throw new Error(label);
    return c;
  };

  it("期間を外すと all。他は残る", () => {
    const withPeriod = { ...base, period: "1y" as const };
    const c = filterConditions(withPeriod, defs, tagNames).find(
      (x) => x.kind === "period",
    )!;
    expect(removeCondition(withPeriod, c)).toEqual(base);
  });
  it("検索語", () => {
    expect(removeCondition(base, find("query", "“謎”")).query).toBe("");
  });
  it("選択肢は 1 つだけ外し、空になった項目は消す", () => {
    expect(removeCondition(base, find("option", "主催 パズル座")).fields).toEqual({
      org: ["b"],
      res: ["ok"],
    });
    expect(removeCondition(base, find("option", "結果 成功")).fields).toEqual({
      org: ["a", "b"],
    });
  });
  it("範囲は下限・上限とも外す", () => {
    expect(removeCondition(base, find("range", "人数 1〜4人")).ranges).toEqual({});
  });
  it("タグ", () => {
    expect(removeCondition(base, find("tag", "#自宅")).tags).toEqual(["night"]);
  });
  it("未記録", () => {
    expect(removeCondition(base, find("unrecorded", "未記録")).unrecorded).toBe(false);
  });
  it("入力は変更しない", () => {
    removeCondition(base, find("option", "主催 パズル座"));
    expect(base.fields.org).toEqual(["a", "b"]);
  });
});

describe("clearConditions", () => {
  const base = f({
    query: "謎",
    fields: { org: ["a"] },
    ranges: { ppl: { min: "1", max: "" } },
    tags: ["home"],
    unrecorded: true,
  });
  it("記録帳は全部外す", () => {
    expect(clearConditions(base)).toEqual(EMPTY_RECORD_FILTER);
  });
  it("記録帳は期間も外れる。timeline では期間が残る", () => {
    const withPeriod = { ...base, period: "y:2026" as const };
    expect(clearConditions(withPeriod)).toEqual(EMPTY_RECORD_FILTER);
    expect(clearConditions(withPeriod, { timeline: true })).toEqual(
      f({ query: "謎", unrecorded: true, period: "y:2026" }),
    );
  });
  it("timeline では検索語・未記録が残る", () => {
    expect(clearConditions(base, { timeline: true })).toEqual(
      f({ query: "謎", unrecorded: true }),
    );
  });
});

describe("relaxSuggestions", () => {
  const posts = [
    post({ fields: [select("org", ["a"]), select("res", ["ng"])] }),
    post({ fields: [select("org", ["b"]), select("res", ["ok"])] }),
    post({ fields: [select("org", ["b"]), select("res", ["ok"])], tags: ["自宅"] }),
    post({ fields: [select("org", ["a"]), select("res", ["ng"])], tags: ["自宅"] }),
    post({ fields: [select("org", ["b"]), select("res", ["ng"])] }),
  ];

  it("外したときの件数の多い順に limit 個。0 件は捨てる", () => {
    // org=a かつ res=ok は 0 件。主催を外す → res=ok が 3 件、結果を外す → org=a が 2 件
    const p = [...posts, post({ fields: [select("org", ["b"]), select("res", ["ok"])] })];
    const filter = f({ fields: { org: ["a"], res: ["ok"] } });
    const out = relaxSuggestions(p, defs, filter, tagNames);
    expect(out.map((s) => [s.condition.label, s.count])).toEqual([
      ["主催 パズル座", 3],
      ["結果 成功", 2],
    ]);
  });

  it("0 件の提案を捨て、limit で切る", () => {
    const filter = f({ fields: { org: ["a"], res: ["ok"] }, tags: ["自宅"] });
    // org を外す → res=ok・自宅 = 1、res を外す → org=a・自宅 = 1、タグを外す → 0
    expect(
      relaxSuggestions(posts, defs, filter, tagNames).map((s) => s.count),
    ).toEqual([1, 1]);
    const filter2 = f({ query: "存在しない語", fields: { org: ["a"] } });
    // 検索語を外す → org=a が 2 件、org を外す → 0 件
    expect(
      relaxSuggestions(posts, defs, filter2, tagNames).map((s) => [
        s.condition.kind,
        s.count,
      ]),
    ).toEqual([["query", 2]]);
    expect(relaxSuggestions(posts, defs, filter, tagNames, undefined, 1)).toHaveLength(1);
  });

  it("同数は条件の順", () => {
    const filter = f({ fields: { org: ["a"], res: ["ok"] } });
    expect(
      relaxSuggestions(posts, defs, filter, tagNames).map((s) => s.condition.kind),
    ).toEqual(["option", "option"]);
    expect(relaxSuggestions(posts, defs, filter, tagNames)[0].condition.fieldId).toBe(
      "org",
    );
  });

  it("どれを外しても 0 件なら []", () => {
    const filter = f({ query: "ない", fields: { org: ["a"] }, tags: ["夜"] });
    expect(relaxSuggestions(posts, defs, filter, tagNames)).toEqual([]);
  });

  it("条件 1 個なら外すと全件", () => {
    const filter = f({ ranges: { ppl: { min: "100", max: "" } } });
    const p = [...posts, post({ fields: [num("ppl", "2")] })];
    expect(relaxSuggestions(p, defs, filter, tagNames)).toEqual([
      { condition: filterConditions(filter, defs, tagNames)[0], count: p.length },
    ]);
  });

  it("期間を外すと件数が戻る提案が出る", () => {
    const now = new Date("2026-10-28T12:00:00+09:00");
    const p = [
      ...posts,
      post({ checkpointAt: "2025-06-01T10:00:00+09:00", fields: [select("org", ["a"])] }),
    ];
    // 2025 年かつ 主催 謎屋 は 0 件。期間を外す → 謎屋 3 件、主催を外す → 2025 年 1 件
    const filter = f({ period: "y:2025", fields: { org: ["b"] } });
    expect(
      relaxSuggestions(p, defs, filter, tagNames, { now }).map((s) => [
        s.condition.label,
        s.count,
      ]),
    ).toEqual([
      ["期間 2025年", 3],
      ["主催 謎屋", 1],
    ]);
  });

  it("timeline では検索語を条件にしない", () => {
    const filter = f({ query: "ない", fields: { org: ["a"], res: ["ok"] } });
    expect(
      relaxSuggestions(posts, defs, filter, tagNames, { timeline: true }).map(
        (s) => s.condition.kind,
      ),
    ).toEqual(["option", "option"]);
  });
});

describe("foldFilterChips", () => {
  const chip = (optionId: string, total: number, active = false): FieldFilterChip => ({
    optionId,
    label: optionId,
    archived: false,
    total,
    count: total,
    active,
    disabled: false,
  });
  const many = (n: number) => Array.from({ length: n }, (_, i) => chip(`o${i}`, i + 1));

  it("8 個以下は全部そのままの順", () => {
    const chips = many(8);
    expect(foldFilterChips(chips)).toEqual({ shown: chips, hidden: 0 });
  });

  it("9 個は total の多い順で上位 5 個、残りは hidden", () => {
    const out = foldFilterChips(many(9));
    expect(out.shown.map((c) => c.optionId)).toEqual(["o8", "o7", "o6", "o5", "o4"]);
    expect(out.hidden).toBe(4);
  });

  it("同数は元の順 (安定)", () => {
    const chips = [...many(9).map((c) => ({ ...c, total: 1 }))];
    expect(foldFilterChips(chips).shown.map((c) => c.optionId)).toEqual([
      "o0",
      "o1",
      "o2",
      "o3",
      "o4",
    ]);
  });

  it("上位の外にある選択中のものも出す", () => {
    const chips = many(10);
    chips[0] = chip("o0", 1, true);
    const out = foldFilterChips(chips);
    expect(out.shown.map((c) => c.optionId)).toEqual([
      "o9",
      "o8",
      "o7",
      "o6",
      "o5",
      "o0",
    ]);
    expect(out.hidden).toBe(4);
  });

  it("未設定は件数が多くても上位に数えない。選択中なら出す", () => {
    const chips = [...many(9), chip(FIELD_UNSET, 100)];
    expect(foldFilterChips(chips).shown.map((c) => c.optionId)).not.toContain(
      FIELD_UNSET,
    );
    expect(foldFilterChips(chips).hidden).toBe(5);
    const active = [...many(9), chip(FIELD_UNSET, 100, true)];
    const out = foldFilterChips(active);
    expect(out.shown.map((c) => c.optionId)).toContain(FIELD_UNSET);
    expect(out.shown).toHaveLength(6);
  });
});

describe("fitChipCount", () => {
  it("全部入ればその数 (+N の幅は取らない)", () => {
    expect(fitChipCount([50, 50, 50], 166, 8, 40)).toBe(3);
  });
  it("入らなければ +N と間隔を取った残りに丸ごと入る数", () => {
    // 残り 200 - 40 - 8 = 152。50 + 8 + 50 = 108、+ 8 + 50 = 166 は入らない
    expect(fitChipCount([50, 50, 50, 50], 200, 8, 40)).toBe(2);
  });
  it("1 個も入らなくても最低 1", () => {
    expect(fitChipCount([300, 50], 200, 8, 40)).toBe(1);
    expect(fitChipCount([300], 200, 8, 40)).toBe(1);
  });
  it("0 個なら 0", () => {
    expect(fitChipCount([], 200, 8, 40)).toBe(0);
  });
});

describe("periodChips", () => {
  const now = new Date("2026-10-28T12:00:00+09:00");
  const posts = [
    post({ checkpointAt: "2024-03-01T10:00:00+09:00", fields: [select("org", ["a"])] }),
    post({ checkpointAt: "2025-03-01T10:00:00+09:00", fields: [select("org", ["b"])] }),
    post({ checkpointAt: "2026-01-01T10:00:00+09:00", fields: [select("org", ["a"])] }),
    post({ checkpointAt: "2026-09-01T10:00:00+09:00", fields: [select("org", ["b"])] }),
    post({ checkpointAt: "2026-10-01T10:00:00+09:00", fields: [select("org", ["a"])] }),
  ];

  it("all を含まず、直近3か月 → 直近1年 → 年の新しい順", () => {
    expect(periodChips(posts, defs, EMPTY_RECORD_FILTER, now).map((c) => c.label)).toEqual([
      "直近3か月",
      "直近1年",
      "2026年",
      "2025年",
      "2024年",
    ]);
  });
  it("count は期間以外の条件を当てた件数", () => {
    const chips = periodChips(posts, defs, f({ fields: { org: ["a"] } }), now);
    expect(chips.map((c) => [c.key, c.count])).toEqual([
      ["3m", 1],
      ["1y", 2],
      ["y:2026", 2],
      ["y:2025", 0],
      ["y:2024", 1],
    ]);
  });
  it("選択中の期間だけ active。count は選択中の期間に左右されない", () => {
    const chips = periodChips(posts, defs, f({ period: "y:2025" }), now);
    expect(chips.filter((c) => c.active).map((c) => c.key)).toEqual(["y:2025"]);
    expect(chips.find((c) => c.key === "y:2026")?.count).toBe(3);
  });
});
