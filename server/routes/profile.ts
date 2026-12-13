import { errorFields, log } from "../logger.js";
import { Hono } from "hono";
import { z } from "zod";
import { iso, type Queryable } from "../db.js";
import { percentile, type AppVariables } from "../http.js";
import { lookupCurrentRegistry } from "../registry.js";
import { nmToMiles } from "../../src/domain/units.js";
import type { EncounterTally } from "../../src/domain/profile.js";

const icaoSchema = z.string().trim().toLowerCase().regex(/^[0-9a-f]{6}$/);

const unknownField = (source = "FAA registry") => ({ value: null, evidenceLevel: "unknown", status: "unknown", source, sourceRecordId: null, sourceEffectiveAt: null, matchMethod: null, limitations: ["No time-applicable source record is available."] });

/**
 * Lifetime encounter tally (observed radius entries) from the caller's saved log, keyed by the verified JWT subject.
 * Never fatal: null when there is no verified user, the log is not migrated, or the lookup fails.
 */
async function loadEncounterTally(db: Queryable, userId: string | undefined, icao24: string): Promise<EncounterTally | null> {
  if (!userId) return null;
  try {
    const { rows } = await db.query<{ encounter_count: number; first_encountered_at: Date | null; last_encountered_at: Date | null; closest_approach_nm: number | null }>(
      `select encounter_count, first_encountered_at, last_encountered_at, closest_approach_nm
         from airintel_private.user_aircraft_tallies where user_id = $1::uuid and icao24 = $2`,
      [userId, icao24],
    );
    const row = rows[0];
    if (!row || row.encounter_count <= 0) return { count: 0, firstEncounteredAt: null, lastEncounteredAt: null, closestApproachMi: null };
    return {
      count: row.encounter_count,
      firstEncounteredAt: iso(row.first_encountered_at) ?? null,
      lastEncounteredAt: iso(row.last_encountered_at) ?? null,
      closestApproachMi: row.closest_approach_nm == null ? null : nmToMiles(row.closest_approach_nm),
    };
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "42P01") log("warn", "profile_encounter_tally_failed", errorFields(error));
    return null;
  }
}

export function profileRoutes(db: Queryable) {
  const app = new Hono<{ Variables: AppVariables }>();

  app.get("/", async (c) => {
    const parsedIcao = icaoSchema.safeParse(c.req.query("icao24"));
    if (!parsedIcao.success) return c.json({ error: "invalid_icao24" }, 400);
    try {
      const aircraftResult = await db.query<{ id: string; icao24: string; registration: string | null; first_seen_at: Date; last_seen_at: Date }>(
        "select id, icao24, registration, first_seen_at, last_seen_at from public.aircraft where icao24 = $1",
        [parsedIcao.data],
      );
      const aircraft = aircraftResult.rows[0];
      if (!aircraft) return c.json({ error: "aircraft_not_found" }, 404);

      const windowEnd = new Date();
      const windowStart = new Date(windowEnd.getTime() - 90 * 86_400_000);
      const [matchResult, operatorResult, positionResult, encounters] = await Promise.all([
        lookupCurrentRegistry(db, aircraft, windowEnd),
        db.query<{ operator_name: string; source_url: string; source_effective_at: Date | null; limitations: string[] }>(
          `select operator_name, source_url, source_effective_at, limitations from public.aircraft_operator_associations
            where aircraft_id = $1 and association_status = 'documented' and review_status = 'verified'
            order by retrieved_at desc limit 1`,
          [aircraft.id],
        ),
        db.query<{ altitude_ft: number | null; altitude_source: string | null; ground_speed_kt: number | null; on_ground: boolean | null; observed_at: Date; source_key: string }>(
          `select p.altitude_ft, p.altitude_source, p.ground_speed_kt, p.on_ground, p.observed_at, s.key as source_key
             from public.aircraft_positions p join public.data_sources s on s.id = p.source_id
            where p.aircraft_id = $1 and p.observed_at >= $2 and p.observed_at <= $3
            order by p.observed_at desc limit 5001`,
          [aircraft.id, windowStart, windowEnd],
        ),
        loadEncounterTally(db, c.get("user")?.id, aircraft.icao24),
      ]);

      const record = matchResult.record;
      const effectiveAt = matchResult.snapshotEffectiveAt;
      const sourced = (value: string | null, status = "available", limitations: string[] = []) => record
        ? { value, evidenceLevel: value == null ? "unknown" : "observed", status: value == null && status === "available" ? "unknown" : status, source: "FAA Releasable Aircraft Database", sourceRecordId: record.record_id, sourceEffectiveAt: effectiveAt, matchMethod: record.match_method, limitations }
        : unknownField();
      const ownerIsDisplayable = record?.owner_visibility === "displayable_entity" && record.registrant_kind !== "individual";
      const ownerStatus = record?.owner_visibility === "withheld" || record?.owner_visibility === "individual_redacted" ? "withheld_or_unavailable" : "unknown";
      const registeredOwner = record ? sourced(ownerIsDisplayable ? record.registrant_display_name : null, ownerIsDisplayable ? "available" : ownerStatus, ["FAA registration does not establish who operated or occupied a particular flight."]) : unknownField();

      const truncated = positionResult.rows.length > 5_000;
      const positions = positionResult.rows.slice(0, 5_000);
      const bySource = new Map<string, typeof positions>();
      for (const position of positions) bySource.set(position.source_key, [...(bySource.get(position.source_key) ?? []), position]);
      const statisticsBySource = [...bySource.entries()].map(([provider, sourcePositions]) => {
        const airborne = sourcePositions.filter((position) => position.on_ground === false);
        const altitudes = airborne.flatMap((position) => (position.altitude_ft == null ? [] : [position.altitude_ft]));
        const speeds = airborne.flatMap((position) => (position.ground_speed_kt == null ? [] : [position.ground_speed_kt]));
        const altitudeSources = new Set(airborne.flatMap((position) => (position.altitude_source ? [position.altitude_source] : [])));
        const sufficientAltitudes = altitudes.length >= 20;
        const sufficientSpeeds = speeds.length >= 20;
        return {
          provider,
          windowStart: windowStart.toISOString(),
          windowEnd: windowEnd.toISOString(),
          validObservationCount: airborne.length,
          observedDays: new Set(airborne.map((position) => position.observed_at.toISOString().slice(0, 10))).size,
          medianAltitudeFt: sufficientAltitudes ? percentile(altitudes, 0.5) : null,
          p10AltitudeFt: sufficientAltitudes ? percentile(altitudes, 0.1) : null,
          p90AltitudeFt: sufficientAltitudes ? percentile(altitudes, 0.9) : null,
          altitudeBasis: altitudeSources.size === 0 ? "unknown" : altitudeSources.size > 1 ? "mixed" : [...altitudeSources][0],
          medianGroundSpeedKt: sufficientSpeeds ? percentile(speeds, 0.5) : null,
          p10GroundSpeedKt: sufficientSpeeds ? percentile(speeds, 0.1) : null,
          p90GroundSpeedKt: sufficientSpeeds ? percentile(speeds, 0.9) : null,
          onGroundExcludedCount: sourcePositions.filter((position) => position.on_ground === true).length,
          unknownGroundStateExcludedCount: sourcePositions.filter((position) => position.on_ground == null).length,
          truncated,
          algorithmVersion: "profile-stats-v1",
        };
      });

      const operator = operatorResult.rows[0];
      const documentedOperator = operator
        ? { value: operator.operator_name, evidenceLevel: "observed", status: "available", source: operator.source_url, sourceRecordId: null, sourceEffectiveAt: iso(operator.source_effective_at), matchMethod: "independently_documented", limitations: operator.limitations ?? [] }
        : unknownField("Independent operator documentation");

      return c.json({
        aircraftId: aircraft.id,
        icao24: aircraft.icao24,
        observedRegistration: aircraft.registration,
        firstObservedAt: iso(aircraft.first_seen_at),
        lastObservedAt: iso(aircraft.last_seen_at),
        registryMatch: {
          status: matchResult.status,
          unavailableReason: matchResult.unavailableReason,
          method: record?.match_method ?? null,
          snapshotEffectiveAt: effectiveAt,
          nNumber: record ? sourced(record.n_number) : unknownField(),
          manufacturer: record ? sourced(record.manufacturer_name) : unknownField(),
          model: record ? sourced(record.model_name) : unknownField(),
          serialNumber: record ? sourced(record.serial_number) : unknownField(),
          registrationStatus: record ? sourced(record.registration_status) : unknownField(),
          registeredOwner,
        },
        operator: { documentedOperator, actualOperatorForFlight: "Unknown" },
        statisticsBySource,
        encounters,
        receivedAt: new Date().toISOString(),
      });
    } catch (error) {
      log("error", "profile_query_failed", errorFields(error));
      return c.json({ error: "profile_query_failed" }, 500);
    }
  });

  return app;
}
