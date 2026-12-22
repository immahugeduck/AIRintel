import { bearingDeg, distanceNm } from "./geometry";

/** One clean row of the "Aircraft in radius" list. All values come from a real observation; null means Unknown. */
export type RadiusRow = {
  icao24: string;
  callsign: string | null;
  registration: string | null;
  aircraftTypeCode: string | null;
  distanceNm: number;
  altitudeFt: number | null;
  onGround: boolean | null;
  groundSpeedKt: number | null;
  trackDeg: number | null;
  verticalRateFpm: number | null;
  /** Direction of the aircraft as seen from the watch center, degrees true (Calculated). */
  bearingDeg: number;
  observedAt: string;
  /** "live" = this session's live gateway, "recorded" = flight recorder or earlier in this session. */
  origin: "live" | "recorded";
  provider: string | null;
  latitude: number;
  longitude: number;
};

type Candidate = {
  icao24: string;
  callsign?: string | null | undefined;
  registration?: string | null | undefined;
  aircraftTypeCode?: string | null | undefined;
  latitude: number;
  longitude: number;
  altitudeFt?: number | null | undefined;
  onGround?: boolean | null | undefined;
  groundSpeedKt?: number | null | undefined;
  trackDeg?: number | null | undefined;
  verticalRateFpm?: number | null | undefined;
  observedAt: string;
  provider?: string | null | undefined;
};

/**
 * Merge live and recorded observations into one row per aircraft (latest observation inside the radius wins;
 * live wins ties), sorted by distance ascending. Observations outside the radius are ignored.
 */
export function buildRadiusRows(live: readonly Candidate[], recorded: readonly Candidate[], center: { latitude: number; longitude: number }, radiusNm: number): RadiusRow[] {
  const rows = new Map<string, RadiusRow>();
  const consider = (item: Candidate, origin: RadiusRow["origin"]) => {
    const time = Date.parse(item.observedAt);
    if (!Number.isFinite(time)) return;
    const distance = distanceNm(center.latitude, center.longitude, item.latitude, item.longitude);
    if (distance > radiusNm) return;
    const key = item.icao24.toLowerCase();
    const previous = rows.get(key);
    const previousTime = previous ? Date.parse(previous.observedAt) : -Infinity;
    if (previous && (time < previousTime || (time === previousTime && previous.origin === "live"))) return;
    rows.set(key, {
      icao24: key,
      callsign: item.callsign?.trim() || previous?.callsign || null,
      registration: item.registration?.trim() || previous?.registration || null,
      aircraftTypeCode: item.aircraftTypeCode?.trim() || previous?.aircraftTypeCode || null,
      distanceNm: distance,
      altitudeFt: item.altitudeFt ?? null,
      onGround: item.onGround ?? null,
      groundSpeedKt: item.groundSpeedKt ?? null,
      trackDeg: item.trackDeg ?? null,
      verticalRateFpm: item.verticalRateFpm ?? null,
      bearingDeg: bearingDeg(center.latitude, center.longitude, item.latitude, item.longitude),
      observedAt: new Date(time).toISOString(),
      origin,
      provider: item.provider ?? null,
      latitude: item.latitude,
      longitude: item.longitude,
    });
  };
  for (const item of recorded) consider(item, "recorded");
  for (const item of live) consider(item, "live");
  return [...rows.values()].sort((a, b) => a.distanceNm - b.distanceNm || a.icao24.localeCompare(b.icao24));
}

export const EARLIER_WINDOW_MS = 60 * 60_000;

/**
 * Splits the radius into who is there now and who was seen there earlier.
 * `now` comes from the live feed only, so its length is the "aircraft in radius" count. A recorded sighting can fill in
 * a missing call sign, registration or type for a live aircraft but can never add an aircraft to `now`.
 * `earlier` is everything else last observed inside within the past hour, most recent first.
 */
export function splitRadiusRows(live: readonly Candidate[], recorded: readonly Candidate[], center: { latitude: number; longitude: number }, radiusNm: number, nowMs: number): { now: RadiusRow[]; earlier: RadiusRow[] } {
  const recent = recorded.filter((item) => nowMs - Date.parse(item.observedAt) <= EARLIER_WINDOW_MS);
  const seen = new Map(buildRadiusRows([], recent, center, radiusNm).map((row) => [row.icao24, row]));
  const now = buildRadiusRows(live, [], center, radiusNm).map((row) => {
    const known = seen.get(row.icao24);
    seen.delete(row.icao24);
    return known ? { ...row, callsign: row.callsign ?? known.callsign, registration: row.registration ?? known.registration, aircraftTypeCode: row.aircraftTypeCode ?? known.aircraftTypeCode } : row;
  });
  const earlier = [...seen.values()].sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt) || a.icao24.localeCompare(b.icao24));
  return { now, earlier };
}

export type RadiusSort = "nearest" | "lowest" | "fastest" | "netted";

/** Sorted copy; unknown values always go last and ties keep nearest-first order. */
export function sortRadiusRows(rows: readonly RadiusRow[], sort: RadiusSort, visits?: ReadonlyMap<string, number> | null): RadiusRow[] {
  const key = (row: RadiusRow): number | null => {
    if (sort === "lowest") return row.onGround ? 0 : row.altitudeFt;
    if (sort === "fastest") return row.groundSpeedKt === null ? null : -row.groundSpeedKt;
    if (sort === "netted") { const count = visits?.get(row.icao24); return count === undefined ? null : -count; }
    return row.distanceNm;
  };
  return [...rows].sort((a, b) => {
    const left = key(a);
    const right = key(b);
    if (left === null || right === null) return left === right ? a.distanceNm - b.distanceNm : left === null ? 1 : -1;
    return left - right || a.distanceNm - b.distanceNm;
  });
}

/** Below this rate an aircraft is described as level (Calculated from the reported vertical rate). */
const LEVEL_FPM = 250;
export type VerticalTrend = "climbing" | "descending" | "level";
export const verticalTrend = (rateFpm: number | null): VerticalTrend | null =>
  rateFpm === null ? null : rateFpm >= LEVEL_FPM ? "climbing" : rateFpm <= -LEVEL_FPM ? "descending" : "level";

/** Slower than this, the reported track is too noisy to say which way the aircraft is going. */
const MIN_MOTION_KT = 30;
/** Within about 15 degrees of square-on, distance is barely changing. */
const PASSING_COSINE = 0.26;
export type RelativeMotion = "closer" | "away" | "passing";
/** Geometry only (Calculated): is the reported track opening or closing distance from the watch center? Never intent. */
export function relativeMotion(row: Pick<RadiusRow, "trackDeg" | "bearingDeg" | "groundSpeedKt" | "onGround">): RelativeMotion | null {
  if (row.onGround || row.trackDeg === null || row.groundSpeedKt === null || row.groundSpeedKt < MIN_MOTION_KT) return null;
  const outward = Math.cos((row.trackDeg - row.bearingDeg) * Math.PI / 180);
  return outward > PASSING_COSINE ? "away" : outward < -PASSING_COSINE ? "closer" : "passing";
}
