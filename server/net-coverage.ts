import { COVERAGE_MAX_STEP_SECONDS, summarizeCoverage, type CoverageResponse } from "../src/domain/net-coverage.js";
import { iso, type Queryable } from "./db.js";
import { errorFields, log } from "./logger.js";

/** Data access for the net's listening log (airintel_private.net_coverage, migration 0011). */

export type CoveredArea = { userId: string; latitude: number; longitude: number; radiusMi: number };

/** A sweep never waits longer than this for its coverage note. */
const WRITE_TIMEOUT_MS = 2_000;

/** Extends each owner's newest stretch when it is recent and the circle is unchanged; otherwise starts a new one. */
export async function writeCoverage(db: Queryable, areas: readonly CoveredArea[], checkedAt: Date): Promise<void> {
  if (areas.length === 0) return;
  await db.query(
    `with area as (
       select * from unnest($1::uuid[], $2::double precision[], $3::double precision[], $4::double precision[]) as a(user_id, latitude, longitude, radius_mi)
     ), extended as (
       update airintel_private.net_coverage c
          set ended_at = greatest(c.ended_at, $5::timestamptz), sweeps = c.sweeps + 1
         from area a
        where c.id = (select n.id from airintel_private.net_coverage n where n.user_id = a.user_id order by n.ended_at desc, n.id desc limit 1)
          and c.ended_at >= $5::timestamptz - make_interval(secs => $6::double precision)
          and c.latitude = a.latitude and c.longitude = a.longitude and c.radius_mi = a.radius_mi
       returning c.user_id
     )
     insert into airintel_private.net_coverage (user_id, latitude, longitude, radius_mi, started_at, ended_at)
     select a.user_id, a.latitude, a.longitude, a.radius_mi, $5::timestamptz, $5::timestamptz
       from area a where a.user_id not in (select user_id from extended)`,
    [areas.map((area) => area.userId), areas.map((area) => area.latitude), areas.map((area) => area.longitude), areas.map((area) => area.radiusMi), checkedAt.toISOString(), COVERAGE_MAX_STEP_SECONDS],
  );
}

/** Best effort for the sweep: never throws and never holds it up, so a coverage problem cannot cost a recording. */
export async function noteCoverage(db: Queryable, areas: readonly CoveredArea[], checkedAt: Date, timeoutMs = WRITE_TIMEOUT_MS): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("net_coverage_timeout")), timeoutMs); });
  try {
    await Promise.race([writeCoverage(db, areas, checkedAt), timeout]);
  } catch (error) {
    log("warn", "net_coverage_failed", errorFields(error));
  } finally {
    clearTimeout(timer);
  }
}

/** The caller's own coverage for the last `hours`. Carries times only, never where the circle was. */
export async function readCoverage(db: Queryable, userId: string, hours: number, now: Date = new Date()): Promise<CoverageResponse> {
  const windowStart = new Date(now.getTime() - hours * 3_600_000);
  const [stored, first] = await Promise.all([
    db.query<{ started_at: Date; ended_at: Date }>(
      `select started_at, ended_at from airintel_private.net_coverage
        where user_id = $1::uuid and ended_at >= $2::timestamptz - make_interval(secs => $4::double precision) and started_at <= $3::timestamptz
        order by started_at`,
      [userId, windowStart.toISOString(), now.toISOString(), COVERAGE_MAX_STEP_SECONDS],
    ),
    db.query<{ known_since: Date | null }>("select min(started_at) as known_since from airintel_private.net_coverage where user_id = $1::uuid", [userId]),
  ]);
  const periods = stored.rows.map((row) => ({ startedAt: iso(row.started_at)!, endedAt: iso(row.ended_at)! }));
  return summarizeCoverage(periods, iso(first.rows[0]?.known_since ?? null), windowStart.toISOString(), now.toISOString());
}
