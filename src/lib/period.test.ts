import { describe, expect, it } from "vitest";
import {
  availablePeriods,
  dayKey,
  dayLabel,
  filterByPeriod,
  monthKey,
  monthKeysBetween,
  periodLabel,
  periodRange,
  spansMultipleYears,
} from "@/lib/period";

const at = (checkpointAt: string) => ({ checkpointAt });

const now = new Date("2026-10-28T12:00:00+09:00");

describe("periodRange / filterByPeriod", () => {
  it("all は両端 null で、同じ参照を返す", () => {
    expect(periodRange("all", now)).toEqual({ from: null, to: null });
    const posts = [at("2020-01-01T00:00:00+09:00"), at("not a date")];
    expect(filterByPeriod(posts, "all", now)).toBe(posts);
  });

  it("3m はちょうど 3 か月前を含み、now と未来の投稿も含む", () => {
    const { from, to } = periodRange("3m", now);
    expect(from?.getTime()).toBe(
      new Date("2026-07-28T12:00:00+09:00").getTime(),
    );
    expect(to).toBeNull();
    const posts = [
      at("2026-07-28T11:59:59.999+09:00"),
      at("2026-07-28T12:00:00+09:00"),
      at("2026-10-28T12:00:00+09:00"),
      at("2026-10-28T12:00:00.001+09:00"),
      at("2027-01-01T00:00:00+09:00"),
    ];
    expect(filterByPeriod(posts, "3m", now)).toEqual([
      posts[1],
      posts[2],
      posts[3],
      posts[4],
    ]);
  });

  it("3m は前の月に同じ日が無ければ末日に寄せる", () => {
    const end = new Date("2026-05-31T10:00:00+09:00");
    expect(periodRange("3m", end).from?.getTime()).toBe(
      new Date("2026-02-28T10:00:00+09:00").getTime(),
    );
  });

  it("1y は 1 年前の同時刻から、終わりは無し", () => {
    expect(periodRange("1y", now).from?.getTime()).toBe(
      new Date("2025-10-28T12:00:00+09:00").getTime(),
    );
    expect(periodRange("1y", now).to).toBeNull();
  });

  it("y:2025 は 1/1 00:00 から 12/31 23:59:59 まで", () => {
    const posts = [
      at("2024-12-31T23:59:59+09:00"),
      at("2025-01-01T00:00:00+09:00"),
      at("2025-12-31T23:59:59+09:00"),
      at("2026-01-01T00:00:00+09:00"),
    ];
    expect(filterByPeriod(posts, "y:2025", now)).toEqual([posts[1], posts[2]]);
  });

  it("y:50 は 1950 年ではなく 50 年", () => {
    const posts = [
      at("0050-06-01T00:00:00+09:00"),
      at("1950-06-01T00:00:00+09:00"),
    ];
    expect(filterByPeriod(posts, "y:50", now)).toEqual([posts[0]]);
    const { from, to } = periodRange("y:50", now);
    expect(from?.getFullYear()).toBe(50);
    expect(to?.getFullYear()).toBe(51);
  });

  it("all 以外では不正な日付を除く", () => {
    const posts = [at("not a date"), at("2026-10-01T00:00:00+09:00")];
    expect(filterByPeriod(posts, "3m", now)).toEqual([posts[1]]);
    expect(filterByPeriod(posts, "y:2026", now)).toEqual([posts[1]]);
  });
});

describe("availablePeriods", () => {
  it("投稿 0 件なら固定 3 つだけ", () => {
    expect(availablePeriods([], now).map((p) => p.key)).toEqual([
      "all",
      "3m",
      "1y",
    ]);
  });

  it("投稿のある年を新しい順に足す", () => {
    const posts = [
      at("2024-03-01T00:00:00+09:00"),
      at("2026-01-01T00:00:00+09:00"),
      at("2024-05-01T00:00:00+09:00"),
      at("not a date"),
    ];
    expect(availablePeriods(posts, now)).toEqual([
      { key: "all", label: "全期間" },
      { key: "3m", label: "直近3か月" },
      { key: "1y", label: "直近1年" },
      { key: "y:2026", label: "2026年" },
      { key: "y:2024", label: "2024年" },
    ]);
  });

  it("年は最大 5 つ (新しい側を残す)", () => {
    const posts = [2019, 2020, 2021, 2022, 2023, 2024, 2025].map((y) =>
      at(`${y}-06-01T00:00:00+09:00`),
    );
    expect(availablePeriods(posts, now).map((p) => p.key)).toEqual([
      "all",
      "3m",
      "1y",
      "y:2025",
      "y:2024",
      "y:2023",
      "y:2022",
      "y:2021",
    ]);
  });

  it("年の境目はローカル時刻 (JST の 1/1 00:30 は UTC では前年)", () => {
    const keys = availablePeriods([at("2026-01-01T00:30:00+09:00")], now).map(
      (p) => p.key,
    );
    expect(keys).toContain("y:2026");
    expect(keys).not.toContain("y:2025");
  });
});

describe("dayKey / monthKey", () => {
  it("JST の日付で切る (UTC では日が変わるケース)", () => {
    expect(dayKey("2026-06-30T23:30:00+09:00")).toBe("2026-06-30");
    expect(dayKey("2026-06-30T23:30:00Z")).toBe("2026-07-01");
    expect(dayKey("2026-07-01T00:30:00+09:00")).toBe("2026-07-01");
    expect(monthKey("2026-06-30T23:30:00+09:00")).toBe("2026-06");
    expect(monthKey("2026-06-30T23:30:00Z")).toBe("2026-07");
  });

  it("不正な日付は null", () => {
    expect(dayKey("not a date")).toBeNull();
    expect(monthKey("")).toBeNull();
  });
});

describe("spansMultipleYears / dayLabel", () => {
  it("単年なら M/D、複数年にまたがれば YYYY/M/D", () => {
    const single = [
      at("2026-01-01T00:30:00+09:00"),
      at("2026-12-31T23:30:00+09:00"),
      at("not a date"),
    ];
    const multi = [
      at("2025-12-31T23:30:00+09:00"),
      at("2026-01-01T00:30:00+09:00"),
    ];
    expect(spansMultipleYears(single)).toBe(false);
    expect(spansMultipleYears(multi)).toBe(true);
    expect(spansMultipleYears([])).toBe(false);
    expect(dayLabel("2026-06-03", spansMultipleYears(single))).toBe("6/3");
    expect(dayLabel("2026-06-03", spansMultipleYears(multi))).toBe("2026/6/3");
  });
});

describe("monthKeysBetween", () => {
  it("同月は 1 つ", () => {
    expect(
      monthKeysBetween(
        new Date("2026-06-01T00:00:00+09:00"),
        new Date("2026-06-30T23:59:59+09:00"),
      ),
    ).toEqual(["2026-06"]);
  });

  it("年跨ぎ", () => {
    expect(
      monthKeysBetween(
        new Date("2025-11-15T00:00:00+09:00"),
        new Date("2026-02-01T00:00:00+09:00"),
      ),
    ).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("逆順は []", () => {
    expect(
      monthKeysBetween(
        new Date("2026-06-01T00:00:00+09:00"),
        new Date("2026-05-31T23:59:59+09:00"),
      ),
    ).toEqual([]);
  });

  it("月は JST で決める (UTC では前月のケース)", () => {
    expect(
      monthKeysBetween(
        new Date("2026-07-01T00:30:00+09:00"),
        new Date("2026-07-01T00:30:00+09:00"),
      ),
    ).toEqual(["2026-07"]);
  });
});

describe("periodLabel", () => {
  it("4 種類", () => {
    expect(periodLabel("all")).toBe("全期間");
    expect(periodLabel("3m")).toBe("直近3か月");
    expect(periodLabel("1y")).toBe("直近1年");
    expect(periodLabel("y:2026")).toBe("2026年");
  });
});
