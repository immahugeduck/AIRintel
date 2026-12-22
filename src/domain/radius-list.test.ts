import { describe, expect, it } from "vitest";
import { buildRadiusRows, relativeMotion, sortRadiusRows, splitRadiusRows, verticalTrend } from "./radius-list";
import { WATCH_RADIUS_NM } from "./units";

// TEST FIXTURES ONLY: synthetic positions used to exercise merge/sort logic; never shipped or shown as real data.
const center = { latitude: 40, longitude: -86 };
const north = (nm: number) => center.latitude + nm / 60.0405;
const iso = (minute: number) => new Date(Date.UTC(2026, 9, 8, 20, minute)).toISOString();

describe("buildRadiusRows", () => {
  it("keeps only aircraft inside the radius and sorts by distance ascending", () => {
    const rows = buildRadiusRows([
      { icao24: "aaa111", latitude: north(5), longitude: -86, observedAt: iso(1) },
      { icao24: "bbb222", latitude: north(1), longitude: -86, observedAt: iso(1) },
      { icao24: "ccc333", latitude: north(9), longitude: -86, observedAt: iso(1) },
    ], [], center, WATCH_RADIUS_NM);
    expect(rows.map((row) => row.icao24)).toEqual(["bbb222", "aaa111"]);
  });

  it("uses the latest observation per aircraft and keeps unknowns as null", () => {
    const rows = buildRadiusRows(
      [{ icao24: "AAA111", latitude: north(2), longitude: -86, observedAt: iso(5), groundSpeedKt: 120 }],
      [{ icao24: "aaa111", callsign: "TEST1", latitude: north(4), longitude: -86, observedAt: iso(1), altitudeFt: 3000 }],
      center, WATCH_RADIUS_NM,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ icao24: "aaa111", origin: "live", groundSpeedKt: 120, altitudeFt: null, callsign: "TEST1", observedAt: iso(5) });
    expect(rows[0]!.distanceNm).toBeCloseTo(2, 2);
  });
});

// Synthetic identity vectors only; never presented as real aircraft.
describe("provider identity in radius rows", () => {
  it("preserves provider-reported type alongside registration", () => {
    const [row] = buildRadiusRows([
      { icao24: "abcdef", registration: "N99ZZ", aircraftTypeCode: "TEST", latitude: 1, longitude: 2, observedAt: "2026-11-08T12:00:00Z" },
    ], [], { latitude: 1, longitude: 2 }, 7);
    expect(row).toMatchObject({ registration: "N99ZZ", aircraftTypeCode: "TEST" });
  });
});

describe("splitRadiusRows", () => {
  const nowMs = Date.parse(iso(59));
  const at = (icao24: string, nm: number, minute: number, extra = {}) => ({ icao24, latitude: north(nm), longitude: -86, observedAt: iso(minute), ...extra });

  it("never counts an aircraft that has left as in radius now", () => {
    const { now, earlier } = splitRadiusRows([at("aaa111", 2, 59)], [at("bbb222", 1, 4), at("ccc333", 3, 50)], center, WATCH_RADIUS_NM, nowMs);
    expect(now.map((row) => row.icao24)).toEqual(["aaa111"]);
    expect(earlier.map((row) => row.icao24)).toEqual(["ccc333", "bbb222"]);
  });
  it("gives the same current count with and without recorded history", () => {
    const live = [at("aaa111", 2, 59), at("bbb222", 5, 59), at("ddd444", 9, 59)];
    const signedOut = splitRadiusRows(live, [], center, WATCH_RADIUS_NM, nowMs);
    const signedIn = splitRadiusRows(live, [at("ccc333", 3, 50), at("aaa111", 1, 58)], center, WATCH_RADIUS_NM, nowMs);
    expect(signedIn.now.map((row) => row.icao24)).toEqual(signedOut.now.map((row) => row.icao24));
    expect(signedIn.now).toHaveLength(2);
  });
  it("fills missing identity from a recorded sighting but keeps the live position", () => {
    const { now, earlier } = splitRadiusRows([at("aaa111", 2, 59)], [at("aaa111", 4, 59, { callsign: "TEST1", registration: "N99ZZ" })], center, WATCH_RADIUS_NM, nowMs);
    expect(now[0]).toMatchObject({ callsign: "TEST1", registration: "N99ZZ", origin: "live" });
    expect(now[0]!.distanceNm).toBeCloseTo(2, 2);
    expect(earlier).toEqual([]);
  });
  it("drops sightings older than an hour", () => {
    expect(splitRadiusRows([], [at("aaa111", 2, 0)], center, WATCH_RADIUS_NM, Date.parse(iso(61))).earlier).toEqual([]);
  });
});

describe("radius row descriptions", () => {
  const rows = buildRadiusRows([
    { icao24: "aaa111", latitude: north(1), longitude: -86, observedAt: iso(1), altitudeFt: 9000, groundSpeedKt: 100 },
    { icao24: "bbb222", latitude: north(2), longitude: -86, observedAt: iso(1) },
    { icao24: "ccc333", latitude: north(3), longitude: -86, observedAt: iso(1), altitudeFt: 1000, groundSpeedKt: 300 },
  ], [], center, WATCH_RADIUS_NM);
  const order = (sort: Parameters<typeof sortRadiusRows>[1], visits?: Map<string, number>) => sortRadiusRows(rows, sort, visits).map((row) => row.icao24);
  it("sorts with unknown values last", () => {
    expect(order("nearest")).toEqual(["aaa111", "bbb222", "ccc333"]);
    expect(order("lowest")).toEqual(["ccc333", "aaa111", "bbb222"]);
    expect(order("fastest")).toEqual(["ccc333", "aaa111", "bbb222"]);
    expect(order("netted", new Map([["bbb222", 4], ["ccc333", 1]]))).toEqual(["bbb222", "ccc333", "aaa111"]);
  });
  it("describes climb and descent, leaving a missing rate unknown", () => {
    expect([1200, -640, 64, null].map(verticalTrend)).toEqual(["climbing", "descending", "level", null]);
  });
  it("tells closing from opening distance without guessing", () => {
    const northOfCenter = { bearingDeg: 0, groundSpeedKt: 120, onGround: null };
    expect(relativeMotion({ ...northOfCenter, trackDeg: 180 })).toBe("closer");
    expect(relativeMotion({ ...northOfCenter, trackDeg: 350 })).toBe("away");
    expect(relativeMotion({ ...northOfCenter, trackDeg: 90 })).toBe("passing");
    expect(relativeMotion({ ...northOfCenter, trackDeg: null })).toBeNull();
    expect(relativeMotion({ ...northOfCenter, trackDeg: 180, groundSpeedKt: 5 })).toBeNull();
  });
});
