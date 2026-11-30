/**
 * Locale-aware formatting via Intl. Numbers, dates and times follow the
 * browser's locale; plural forms use English because the UI text is English.
 */

// Intl.DurationFormat (Chrome 129+) is only in newer TypeScript libs, so look it up typed.
type DurationFormatConstructor = new (
  locale?: string,
  options?: { style?: "long" | "short" | "narrow" | "digital" },
) => { format(duration: { hours?: number; minutes?: number; seconds?: number }): string };
const { DurationFormat } = Intl as unknown as { DurationFormat: DurationFormatConstructor };

const count = new Intl.NumberFormat();
const pluralRules = new Intl.PluralRules("en");
const duration = new DurationFormat(undefined, { style: "short" });
const relativeDay = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const timeWithSeconds = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
const dayMonth = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const BYTE_UNITS = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;
const byteFormats = new Map<string, Intl.NumberFormat>();

/** 1536 -> "1.5 kB" (binary steps, as file managers on most systems show). Never breaks across lines. */
export function formatBytes(n: number): string {
  let i = 0;
  while (n >= 1024 && i < BYTE_UNITS.length - 1) {
    n /= 1024;
    i++;
  }
  const digits = i && n < 100 ? 1 : 0;
  const key = `${i}:${digits}`;
  let fmt = byteFormats.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(undefined, {
      style: "unit",
      unit: BYTE_UNITS[i],
      unitDisplay: "short",
      maximumFractionDigits: digits,
    });
    byteFormats.set(key, fmt);
  }
  return fmt.format(n).replaceAll(" ", "\u00a0");
}

export const formatCount = (n: number) => count.format(n);

/** plural(3, "item") -> "3 items" */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${pluralRules.select(n) === "one" ? one : many}`;
}

/** Rounded to the most useful unit: "45 sec", "12 min", "2 hr, 5 min". */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return duration.format({ seconds: s });
  const m = Math.round(s / 60);
  if (m < 60) return duration.format({ minutes: m });
  return duration.format({ hours: Math.floor(m / 60), minutes: m % 60 || undefined });
}

/** Log timestamps, e.g. "14:03:27". */
export const formatTime = (ts: number = Date.now()) => timeWithSeconds.format(ts);

/** "today, 14:03" / "yesterday, 09:12" / "2 Nov, 14:03" / "2 Nov 2024" */
export function formatWhen(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(d)) / 86_400_000);
  if (days === 0 || days === 1) return `${relativeDay.format(-days, "day")}, ${time.format(d)}`;
  if (d.getFullYear() === new Date(now).getFullYear())
    return `${dayMonth.format(d)}, ${time.format(d)}`;
  return fullDate.format(d);
}
