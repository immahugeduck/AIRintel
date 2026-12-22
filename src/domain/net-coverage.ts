import { z } from "zod";

/**
 * Listening coverage of the always-on net: when it was checking the watch area, whether or not it saw anything.
 * Time before the first logged check is Unknown, never "covered" or "not covered".
 */

/**
 * Checks no further apart than this are one unbroken stretch. Two triggers can run the sweep: a loop every ~32 s and a
 * once-a-minute one that is skipped when an area was checked in the last 30 s. When the loop stops, the next check can
 * land about 97 s later, so 90 s would report silences that never happened. A fast jet needs about 2 minutes to cross.
 */
export const COVERAGE_MAX_STEP_SECONDS = 120;
export const COVERAGE_MAX_HOURS = 168;
/** A silence longer than this earns a warning next to the netted list. */
export const COVERAGE_NOTICE_MINUTES = 10;

const utc = z.iso.datetime({ offset: true });
const periodSchema = z.object({ startedAt: utc, endedAt: utc });
export type CoveragePeriod = z.infer<typeof periodSchema>;

export const coverageResponseSchema = z.object({
  windowStart: utc,
  windowEnd: utc,
  /** First check ever logged for this account; null when nothing has been logged yet. */
  knownSince: utc.nullable(),
  /** Unbroken listening stretches inside the window, oldest first. */
  periods: z.array(periodSchema),
  /** Silences inside the known part of the window, oldest first. */
  gaps: z.array(periodSchema),
  windowMinutes: z.number().nonnegative(),
  /** The part of the window since logging began. Percentages are of this. */
  knownMinutes: z.number().nonnegative(),
  coveredMinutes: z.number().nonnegative(),
  longestGapMinutes: z.number().nonnegative(),
});
export type CoverageResponse = z.infer<typeof coverageResponseSchema>;

export const coverageQuerySchema = z.object({ hours: z.coerce.number().int().min(1).max(COVERAGE_MAX_HOURS).default(24) });

const minutes = (ms: number) => Math.round(ms / 6_000) / 10;
export const periodMinutes = (period: CoveragePeriod) => minutes(Date.parse(period.endedAt) - Date.parse(period.startedAt));

/**
 * Pure coverage math. Stretches closer together than COVERAGE_MAX_STEP_SECONDS are joined (moving the circle starts a
 * new stored row without a silence), as are the window's start and end, so the wait for the next check is not a gap.
 */
export function summarizeCoverage(stored: readonly CoveragePeriod[], knownSince: string | null, windowStart: string, windowEnd: string): CoverageResponse {
  const start = Date.parse(windowStart);
  const end = Date.parse(windowEnd);
  const stepMs = COVERAGE_MAX_STEP_SECONDS * 1000;
  const knownStart = knownSince === null ? end : Math.min(end, Math.max(start, Date.parse(knownSince)));
  const merged: { from: number; to: number }[] = [];
  const clipped = stored
    .map((period) => ({ from: Date.parse(period.startedAt), to: Date.parse(period.endedAt) }))
    // Keep a stretch that ended just before the window: it joins the window's first one.
    .filter((period) => period.to >= knownStart - stepMs && period.from <= end)
    .sort((a, b) => a.from - b.from);
  for (const period of clipped) {
    const last = merged.at(-1);
    if (last && period.from - last.to <= stepMs) last.to = Math.max(last.to, period.to);
    else merged.push({ ...period });
  }
  const periods: { from: number; to: number }[] = [];
  const gaps: { from: number; to: number }[] = [];
  let cursor = knownStart;
  for (const period of merged) {
    if (period.to < knownStart) continue; // ended just before the window and joined nothing in it
    const from = Math.max(knownStart, period.from);
    const to = end - period.to <= stepMs ? end : Math.max(knownStart, period.to);
    if (from - cursor > (cursor === knownStart ? stepMs : 0)) gaps.push({ from: cursor, to: from });
    periods.push({ from: from - cursor <= stepMs && cursor === knownStart ? knownStart : from, to });
    cursor = to;
  }
  if (cursor < end && knownSince !== null) gaps.push({ from: cursor, to: end });
  const iso = (period: { from: number; to: number }): CoveragePeriod => ({ startedAt: new Date(period.from).toISOString(), endedAt: new Date(period.to).toISOString() });
  const total = (list: readonly { from: number; to: number }[]) => list.reduce((sum, period) => sum + period.to - period.from, 0);
  return {
    windowStart: new Date(start).toISOString(),
    windowEnd: new Date(end).toISOString(),
    knownSince: knownSince === null ? null : new Date(Date.parse(knownSince)).toISOString(),
    periods: periods.map(iso),
    gaps: gaps.map(iso),
    windowMinutes: minutes(end - start),
    knownMinutes: minutes(end - knownStart),
    coveredMinutes: minutes(total(periods)),
    longestGapMinutes: minutes(gaps.reduce((longest, gap) => Math.max(longest, gap.to - gap.from), 0)),
  };
}

/** Whole percent of the known time that was covered, rounded down so 100% means no silence at all. Null = Unknown. */
export const coveredPercent = (coverage: CoverageResponse): number | null =>
  coverage.knownMinutes <= 0 ? null : Math.floor(Math.min(1, coverage.coveredMinutes / coverage.knownMinutes) * 100);

export const longestGap = (coverage: CoverageResponse): CoveragePeriod | null =>
  coverage.gaps.reduce<CoveragePeriod | null>((longest, gap) => (longest && periodMinutes(longest) >= periodMinutes(gap) ? longest : gap), null);

/** "45 sec", "22 min", "1 h 5 min". */
export function formatDuration(totalMinutes: number): string {
  if (totalMinutes < 1) return `${Math.round(totalMinutes * 60)} sec`;
  const whole = Math.round(totalMinutes);
  return whole < 60 ? `${whole} min` : `${Math.floor(whole / 60)} h${whole % 60 ? ` ${whole % 60} min` : ""}`;
}

/** One line for the netted list when passes may be missing; null when no silence was long enough to matter. */
export function coverageNotice(coverage: CoverageResponse | undefined): string | null {
  if (!coverage || coverage.longestGapMinutes <= COVERAGE_NOTICE_MINUTES) return null;
  const silent = coverage.gaps.reduce((sum, gap) => sum + periodMinutes(gap), 0);
  return `The always-on net was not listening for ${formatDuration(silent)} in the last ${formatDuration(coverage.windowMinutes)}, so passes may be missing unless the app was open.`;
}
