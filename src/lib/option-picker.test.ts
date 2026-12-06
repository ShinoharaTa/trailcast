import { describe, expect, it } from "vitest";
import {
  countOptionUsage,
  inputOptions,
  orderByUsage,
  pickRowText,
  searchOptions,
  splitMatch,
  usesOptionPicker,
} from "@/lib/option-picker";
import type { FieldDef, FieldOption, FieldValue } from "@/lib/types";

const sel = (field: string, options: string[]): FieldValue => ({
  $type: "net.shino3.trailcast.post#selectValue",
  field,
  options,
});

const organizer: FieldDef = {
  id: "org",
  label: "主催",
  type: "select",
  options: [
    { id: "a", label: "パズル座" },
    { id: "b", label: "SCRAP" },
    { id: "c", label: "旧主催", archived: true },
  ],
};

const kind: FieldDef = {
  id: "kind",
  label: "形式",
  type: "select",
  multiple: true,
  options: [
    { id: "hall", label: "ホール" },
    { id: "room", label: "ルーム" },
  ],
};

const people: FieldDef = { id: "people", label: "人数", type: "number" };

const optionsOf = (n: number, archived = 0): FieldOption[] =>
  Array.from({ length: n + archived }, (_, i) => ({
    id: `o${i}`,
    label: `選択肢${i}`,
    archived: i >= n ? true : undefined,
  }));

describe("countOptionUsage", () => {
  it("select だけを数え、複数選択は延べ数、値の無い投稿は数えない", () => {
    const usage = countOptionUsage(
      [
        { fields: [sel("org", ["a"]), sel("kind", ["hall", "room"])] },
        { fields: [sel("org", ["a"]), sel("kind", ["hall"])] },
        { fields: [{ $type: "net.shino3.trailcast.post#numberValue", field: "people", value: "4" }] },
        {},
      ],
      [organizer, kind, people],
    );
    expect(usage).toEqual({
      org: { a: 2, b: 0, c: 0 },
      kind: { hall: 2, room: 1 },
    });
  });
});

describe("inputOptions", () => {
  it("archived は除き、選択済みの archived は残す", () => {
    expect(inputOptions(organizer, []).map((o) => o.id)).toEqual(["a", "b"]);
    expect(inputOptions(organizer, ["c"]).map((o) => o.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});

describe("usesOptionPicker", () => {
  it("入力に出す選択肢が 8 個なら false、9 個なら true", () => {
    const def = (options: FieldOption[]): FieldDef => ({
      id: "f",
      label: "f",
      type: "select",
      options,
    });
    expect(usesOptionPicker(def(optionsOf(8)), [])).toBe(false);
    expect(usesOptionPicker(def(optionsOf(9)), [])).toBe(true);
    // archived は数えない。選択済みの archived は数える
    expect(usesOptionPicker(def(optionsOf(8, 1)), [])).toBe(false);
    expect(usesOptionPicker(def(optionsOf(8, 1)), ["o8"])).toBe(true);
  });

  it("select 以外は false", () => {
    expect(usesOptionPicker(people, [])).toBe(false);
  });
});

describe("orderByUsage", () => {
  const opts = [{ id: "x" }, { id: "y" }, { id: "z" }, { id: "new" }];

  it("回数の多い順。同数は元の順", () => {
    expect(
      orderByUsage(opts, { x: 1, y: 3, z: 1, new: 0 }).map((o) => o.id),
    ).toEqual(["y", "x", "z", "new"]);
  });

  it("usage に無い id (追加直後) は 0 回として末尾", () => {
    expect(orderByUsage(opts, { z: 2, x: 1, y: 1 }).map((o) => o.id)).toEqual([
      "z",
      "x",
      "y",
      "new",
    ]);
  });

  it("usage が無ければ元の順", () => {
    expect(orderByUsage(opts).map((o) => o.id)).toEqual([
      "x",
      "y",
      "z",
      "new",
    ]);
  });
});

describe("searchOptions", () => {
  const opts = [
    { id: "a", label: "パズル座" },
    { id: "b", label: "SCRAP" },
    { id: "c", label: "なぞとき工房" },
  ];

  it("空の語は全件で exact は false", () => {
    expect(searchOptions(opts, "  ")).toEqual({ hits: opts, exact: false });
  });

  it("部分一致", () => {
    expect(searchOptions(opts, "パズ")).toEqual({
      hits: [opts[0]],
      exact: false,
    });
  });

  it("全角英数と大文字小文字を区別しない", () => {
    expect(searchOptions(opts, "ｓｃｒ").hits).toEqual([opts[1]]);
    expect(searchOptions(opts, "scrap").hits).toEqual([opts[1]]);
  });

  it("0 件", () => {
    expect(searchOptions(opts, "ほげ")).toEqual({ hits: [], exact: false });
  });

  it("同じ名前があれば exact", () => {
    expect(searchOptions(opts, "scrap").exact).toBe(true);
    expect(searchOptions(opts, " パズル座 ").exact).toBe(true);
    expect(searchOptions(opts, "#パズル座").exact).toBe(true);
  });
});

describe("splitMatch", () => {
  it("先頭・途中で分ける", () => {
    expect(splitMatch("パズル座", "パズ")).toEqual(["", "パズ", "ル座"]);
    expect(splitMatch("SCRAP", "cr")).toEqual(["S", "CR", "AP"]);
  });

  it("全角・大文字小文字の入力でも、元の表記のまま分ける", () => {
    expect(splitMatch("SCRAP本店", "ｓｃｒ")).toEqual(["", "SCR", "AP本店"]);
    expect(splitMatch("ＡＢＣ謎", "bc")).toEqual(["Ａ", "ＢＣ", "謎"]);
  });

  it("1 文字が複数文字に展開されるときはその文字ごと", () => {
    expect(splitMatch("㍻の謎", "平")).toEqual(["", "㍻", "の謎"]);
  });

  it("見つからなければ null", () => {
    expect(splitMatch("パズル座", "謎")).toBeNull();
  });
});

describe("pickRowText", () => {
  it("単一・複数・定義に無い id", () => {
    expect(pickRowText(organizer, ["a"])).toBe("パズル座");
    expect(pickRowText(kind, ["room", "hall"])).toBe("ルーム、ホール");
    expect(pickRowText(organizer, ["zzz", "b"])).toBe("SCRAP");
    expect(pickRowText(organizer, [])).toBe("");
  });
});
