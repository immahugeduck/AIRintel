import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoveragePanel, formatGapTimes, type CoverageState } from "./CoveragePanel";
import { summarizeCoverage } from "../domain/net-coverage";

// Synthetic times only.
const at = (hour: number, minute = 0) => new Date(Date.UTC(2026, 11, 20, hour, minute)).toISOString();
const show = (state: CoverageState) => renderToStaticMarkup(<CoveragePanel state={state} onRetry={() => undefined} timeZone="UTC" />);
const ready = (periods: [string, string][], since: string | null) => show({ kind: "ready", data: summarizeCoverage(periods.map(([startedAt, endedAt]) => ({ startedAt, endedAt })), since, at(0), at(24)) });

describe("listening log panel", () => {
  it("shows the percentage and the longest gap in plain words", () => {
    const html = ready([[at(0), at(19, 8)], [at(19, 30), at(24)]], at(-48));
    expect(html).toContain("98%");
    expect(html).toContain("1 gap. Longest: 22 min, Sun 7:08 PM to 7:30 PM.");
    expect(html).not.toContain("Unknown");
  });
  it("labels time before logging began as Unknown", () => {
    const html = ready([[at(20), at(24)]], at(20));
    expect(html).toContain("of the last 4 h");
    expect(html).toContain("coverage-unknown");
    expect(html).toContain("No gaps.");
  });
  it("has its own message for every other state", () => {
    expect(ready([], null)).toContain("No checks logged yet");
    expect(show({ kind: "loading" })).toContain("Loading the listening log");
    expect(show({ kind: "signed-out" })).toContain("Sign in");
    expect(show({ kind: "not-migrated" })).toContain("migration 0011");
    expect(show({ kind: "error", message: "Server answered 500" })).toMatch(/Server answered 500.*Try again/);
  });
  it("adds the weekday only when the gap began on another day", () => {
    expect(formatGapTimes({ startedAt: at(1), endedAt: at(2) }, at(23), "UTC")).toBe("1:00 AM to 2:00 AM");
  });
});
