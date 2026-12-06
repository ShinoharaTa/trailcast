// 期間と日付キーの純関数。記録 (分析・一覧) の絞り込みの「期間」と集計で使う。
// review.ts から移した (#140)。record.ts がこのファイルを import するので、ここから
// record.ts は import しない (循環を避ける)。
//
// 日付キー・期間はブラウザのローカル時刻で作る (タイムラインの日付グループと同じ)。
// 「いま」に依存する関数は now を引数で受け取る (テストで固定する)。

// ─── 期間 ────────────────────────────────────────────────────

export type PeriodKey = "all" | "3m" | "1y" | `y:${number}`;
export interface Period {
  key: PeriodKey;
  label: string;
}

/** 年ごとの期間チップの上限 */
export const MAX_YEAR_PERIODS = 5;

const FIXED_PERIODS: Period[] = [
  { key: "all", label: "全期間" },
  { key: "3m", label: "直近3か月" },
  { key: "1y", label: "直近1年" },
];

/** ISO 文字列 → Date。不正なら null */
export function parseTime(iso: string): Date | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 固定 3 つ + 投稿がある年 (新しい順、最大 5)。投稿が 0 件なら固定 3 つだけ */
export function availablePeriods(
  posts: { checkpointAt: string }[],
  // 年チップは投稿から作るので now は使わない (シグネチャは仕様に揃える)
  _now: Date,
): Period[] {
  // 未使用引数の lint (no-unused-vars) を避ける
  void _now;
  const years = new Set<number>();
  for (const p of posts) {
    const d = parseTime(p.checkpointAt);
    if (d) years.add(d.getFullYear());
  }
  const yearPeriods = [...years]
    .sort((a, b) => b - a)
    .slice(0, MAX_YEAR_PERIODS)
    .map((y): Period => ({ key: `y:${y}`, label: `${y}年` }));
  return [...FIXED_PERIODS, ...yearPeriods];
}

/** "直近3か月" "直近1年" "2026年"。all は "全期間" */
export function periodLabel(key: PeriodKey): string {
  const fixed = FIXED_PERIODS.find((p) => p.key === key);
  if (fixed) return fixed.label;
  return `${Number(key.slice(2))}年`;
}

/** months か月前の同時刻。前の月に同じ日が無ければその月の末日に寄せる (5/31 の 3 か月前 → 2/28) */
function monthsBefore(now: Date, months: number): Date {
  const d = new Date(now.getTime());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() - months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}

/** その年の 1/1 00:00 (ローカル)。new Date(y, 0, 1) は 0〜99 年を 1900 年代にするので使わない */
function startOfYear(year: number): Date {
  const d = new Date(0);
  d.setFullYear(year, 0, 1);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * [from, to) をローカル時刻で。all は両方 null。
 * 3m / 1y は now の 3 か月 / 1 年前の同時刻から。to は null (未来日時の投稿や、
 * now より後に入ってきた投稿も含める)。
 * y:N はその年の 1/1 00:00 から翌年 1/1 00:00 まで。
 */
export function periodRange(
  key: PeriodKey,
  now: Date,
): { from: Date | null; to: Date | null } {
  if (key === "all") return { from: null, to: null };
  if (key === "3m") return { from: monthsBefore(now, 3), to: null };
  if (key === "1y") return { from: monthsBefore(now, 12), to: null };
  const year = Number(key.slice(2));
  return { from: startOfYear(year), to: startOfYear(year + 1) };
}

/** 期間内の投稿。all は同じ参照を返す。それ以外では不正な日付の投稿を除く */
export function filterByPeriod<T extends { checkpointAt: string }>(
  posts: T[],
  key: PeriodKey,
  now: Date,
): T[] {
  if (key === "all") return posts;
  const { from, to } = periodRange(key, now);
  return posts.filter((p) => {
    const d = parseTime(p.checkpointAt);
    if (!d) return false;
    const t = d.getTime();
    return (!from || t >= from.getTime()) && (!to || t < to.getTime());
  });
}

// ─── 日付キー ────────────────────────────────────────────────

/** 2 桁の 0 埋め */
export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** "YYYY-MM-DD" (ローカル)。不正なら null */
export function dayKey(iso: string): string | null {
  const d = parseTime(iso);
  if (!d) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** "YYYY-MM" (ローカル)。不正なら null */
export function monthKey(iso: string): string | null {
  const d = parseTime(iso);
  if (!d) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

/** from の月から to の月まで "YYYY-MM" を昇順で (両端含む)。from > to なら [] */
export function monthKeysBetween(from: Date, to: Date): string[] {
  const keys: string[] = [];
  let y = from.getFullYear();
  let m = from.getMonth();
  const endY = to.getFullYear();
  const endM = to.getMonth();
  while (y < endY || (y === endY && m <= endM)) {
    keys.push(`${y}-${pad2(m + 1)}`);
    m += 1;
    if (m === 12) {
      m = 0;
      y += 1;
    }
  }
  return keys;
}

/** 投稿 (不正な日付は除く) が複数の年 (ローカル) にまたがるか */
export function spansMultipleYears(posts: { checkpointAt: string }[]): boolean {
  let year: number | null = null;
  for (const p of posts) {
    const d = parseTime(p.checkpointAt);
    if (!d) continue;
    if (year === null) year = d.getFullYear();
    else if (d.getFullYear() !== year) return true;
  }
  return false;
}

/** dayKey ("YYYY-MM-DD") → "M/D"。withYear なら "YYYY/M/D" */
export function dayLabel(day: string, withYear: boolean): string {
  const [y, m, d] = day.split("-");
  const md = `${Number(m)}/${Number(d)}`;
  return withYear ? `${Number(y)}/${md}` : md;
}
