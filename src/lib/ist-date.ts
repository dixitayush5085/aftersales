/**
 * Asia/Kolkata (IST) calendar helpers. IST is a fixed UTC+05:30 with no DST, so month
 * boundaries are computed with plain arithmetic and never depend on the server's timezone.
 */
export const IST_TIME_ZONE = "Asia/Kolkata";
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export type MonthRange = {
  /** First instant of the month in IST (inclusive). */
  start: Date;
  /** First instant of the next month in IST (exclusive). Use `$lt`. */
  end: Date;
  /** Last millisecond of the month in IST (inclusive), for display or `$lte`. */
  endInclusive: Date;
  year: number;
  /** 1-12 */
  month: number;
  /** "YYYY-MM" */
  key: string;
  label: string;
};

export function istParts(date: Date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
}

export function istMonthRangeFor(year: number, month: number): MonthRange {
  const startMs = Date.UTC(year, month - 1, 1) - IST_OFFSET_MS;
  const endMs = Date.UTC(year, month, 1) - IST_OFFSET_MS;
  return {
    start: new Date(startMs),
    end: new Date(endMs),
    endInclusive: new Date(endMs - 1),
    year: new Date(Date.UTC(year, month - 1, 1)).getUTCFullYear(),
    month: new Date(Date.UTC(year, month - 1, 1)).getUTCMonth() + 1,
    key: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`,
    label: new Date(Date.UTC(year, month - 1, 15)).toLocaleString("en-IN", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
  };
}

/** Month containing `ref` (default: now), in IST. */
export function istMonthRange(ref: Date = new Date()): MonthRange {
  const { year, month } = istParts(ref);
  return istMonthRangeFor(year, month);
}

export function currentIstMonthKey() {
  return istMonthRange().key;
}

export function parseMonthKey(key: string | null | undefined): MonthRange | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec((key || "").trim());
  if (!match) return null;
  return istMonthRangeFor(Number(match[1]), Number(match[2]));
}

export function shiftMonthKey(key: string, delta: number) {
  const range = parseMonthKey(key) ?? istMonthRange();
  const total = range.year * 12 + (range.month - 1) + delta;
  return istMonthRangeFor(Math.floor(total / 12), (total % 12) + 1).key;
}

/** A period is either one IST month or "all" (no date bound). */
export type Period = { kind: "month"; range: MonthRange } | { kind: "all" };

export function resolvePeriod(raw: string | null | undefined): Period {
  if ((raw || "").trim().toLowerCase() === "all") return { kind: "all" };
  return { kind: "month", range: parseMonthKey(raw) ?? istMonthRange() };
}

export function periodKey(period: Period) {
  return period.kind === "all" ? "all" : period.range.key;
}

export function periodLabel(period: Period) {
  return period.kind === "all" ? "All time" : period.range.label;
}

/** Mongo date filter for a field, bounded on both ends. Empty object for "all". */
export function periodFilter(field: string, period: Period): Record<string, unknown> {
  if (period.kind === "all") return {};
  return { [field]: { $gte: period.range.start, $lt: period.range.end } };
}

/** "YYYY-MM-DD" of the IST calendar day containing `date`. */
export function istDateKey(date: Date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/**
 * Turn an IST calendar date ("YYYY-MM-DD") into an instant. Today's date resolves to
 * the current moment (keeps same-day entries in order); any other day resolves to
 * 00:00 IST. Returns null for invalid dates.
 */
export function istDateToInstant(key: string | null | undefined, now: Date = new Date()): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((key || "").trim());
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const midnight = Date.UTC(y, m - 1, d);
  const check = new Date(midnight);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  if (istDateKey(now) === key!.trim()) return now;
  return new Date(midnight - IST_OFFSET_MS);
}

/** 00:00 IST of the day containing `date`. */
export function istStartOfDay(date: Date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_OFFSET_MS);
}

/** Whole IST calendar days from `from` to `to` (default now). */
export function istDaysBetween(from: Date, to: Date = new Date()) {
  return Math.round((istStartOfDay(to).getTime() - istStartOfDay(from).getTime()) / 86_400_000);
}

/** The instant `days` whole IST days before today's 00:00 IST. */
export function istDaysAgo(days: number, now: Date = new Date()) {
  return new Date(istStartOfDay(now).getTime() - days * 86_400_000);
}

/**
 * Only ADMIN and MANAGER may look at past months or "all time". Every other role
 * (ACCOUNT_SPECIALIST, and any unknown value, so this fails closed) is held to the
 * current IST month.
 */
export function isPeriodRestricted(role: string | null | undefined) {
  return role !== "ADMIN" && role !== "MANAGER";
}

/** Force a restricted role onto the current IST month; leave others as requested. */
export function clampPeriodForRole(period: Period, role: string | null | undefined): Period {
  return isPeriodRestricted(role) ? { kind: "month", range: istMonthRange() } : period;
}

/** Parse `?period=` and apply the role clamp in one step. */
export function resolvePeriodForRole(raw: string | null | undefined, role: string | null | undefined): Period {
  return clampPeriodForRole(resolvePeriod(raw), role);
}
