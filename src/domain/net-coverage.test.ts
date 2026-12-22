import { describe, expect, it } from "vitest";
import { coverageNotice, coverageResponseSchema, coveredPercent, formatDuration, longestGap, summarizeCoverage } from "./net-coverage";

// Synthetic times only.
const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 11, 20, 0, minute, second)).toISOString();
const period = (from: number, to: number) => ({ startedAt: at(from), endedAt: at(to) });

describe("summarizeCoverage", () => {
  it("measures listening time and the silences between stretches", () => {
    const result = summarizeCoverage([period(0, 20), period(42, 60)], at(-600), at(0), at(60));
    expect(coverageResponseSchema.parse(result)).toMatchObject({ windowMinutes: 60, knownMinutes: 60, coveredMinutes: 38, longestGapMinutes: 22, gaps: [period(20, 42)] });
    expect(coveredPercent(result)).toBe(63);
    expect(longestGap(result)).toEqual(period(20, 42));
  });
  it("clips a stretch that crosses either edge of the window", () => {
    expect(summarizeCoverage([period(-30, 90)], at(-600), at(0), at(60))).toMatchObject({ coveredMinutes: 60, gaps: [], periods: [period(0, 60)] });
  });
  it("counts silence at the start and end of the window", () => {
    expect(summarizeCoverage([period(10, 50)], at(-600), at(0), at(60)).gaps).toEqual([period(0, 10), period(50, 60)]);
    expect(summarizeCoverage([], at(-600), at(0), at(60))).toMatchObject({ coveredMinutes: 0, longestGapMinutes: 60, gaps: [period(0, 60)] });
  });
  it("does not call the wait for the next check, or a moved circle, a gap", () => {
    const moved = summarizeCoverage([{ startedAt: at(0), endedAt: at(30) }, { startedAt: at(30, 32), endedAt: at(59, 15) }], at(-600), at(0), at(60));
    expect(moved).toMatchObject({ gaps: [], coveredMinutes: 60 });
    expect(coveredPercent(moved)).toBe(100);
  });
  it("treats exactly 2 minutes as unbroken and a second more as a gap", () => {
    const step = (second: number) => summarizeCoverage([period(0, 30), { startedAt: at(30, second), endedAt: at(60) }], at(-600), at(0), at(60)).gaps.length;
    expect([step(97), step(120), step(121)]).toEqual([0, 0, 1]);
  });
  it("keeps time before logging began Unknown, not covered or silent", () => {
    const result = summarizeCoverage([period(45, 60)], at(45), at(0), at(60));
    expect(result).toMatchObject({ windowMinutes: 60, knownMinutes: 15, coveredMinutes: 15, gaps: [] });
    expect(coveredPercent(result)).toBe(100);
    const nothing = summarizeCoverage([], null, at(0), at(60));
    expect(nothing).toMatchObject({ knownSince: null, knownMinutes: 0, gaps: [], periods: [] });
    expect(coveredPercent(nothing)).toBeNull();
  });
  it("never rounds up to 100% when there was a silence", () => {
    expect(coveredPercent(summarizeCoverage([period(0, 5000), period(5003, 10080)], at(-600), at(0), at(10080)))).toBe(99);
  });
});

describe("coverage wording", () => {
  it("warns only past 10 minutes and allows for the open app", () => {
    const gap = (minutes: number) => summarizeCoverage([period(0, 20), period(20 + minutes, 60)], at(-600), at(0), at(60));
    expect(coverageNotice(gap(10))).toBeNull();
    expect(coverageNotice(gap(22))).toBe("The always-on net was not listening for 22 min in the last 1 h, so passes may be missing unless the app was open.");
    expect(coverageNotice(undefined)).toBeNull();
  });
  it("formats durations", () => {
    expect([0.5, 22, 60, 65, 1440].map(formatDuration)).toEqual(["30 sec", "22 min", "1 h", "1 h 5 min", "24 h"]);
  });
});
