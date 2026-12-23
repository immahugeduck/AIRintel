import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { QueryResultRow } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { logExportPageSchema, nettedResponseSchema } from "../src/domain/netted.js";
import { createApp } from "./app.js";
import type { Queryable } from "./db.js";
import { EXPORT_PAGE } from "./routes/history.js";

// SYNTHETIC TEST VECTORS ONLY (invented aircraft and accounts), in an ephemeral WASM PostgreSQL instance with the real DDL.
let pg: PGlite;
const me = "55555555-5555-4555-8555-555555555555";
const other = "66666666-6666-4666-8666-666666666666";
const origin = "http://localhost:5173";
const db: Queryable = {
  query: async <Row extends QueryResultRow>(text: string, params?: readonly unknown[]) =>
    (text.includes("access_grants") ? { rows: [{ allowed: true }] } : await pg.query<Row>(text, [...(params ?? [])])) as never,
};
const app = createApp({ db, verifier: async (token) => ({ id: token === "other" ? other : me, email: "t@example.com" }), allowedOrigins: new Set([origin]), adsb: null, historyRateLimit: 1_000 });
const get = (query: string, token = "me") => app.request(`/history?${query}`, { headers: { origin, authorization: `Bearer ${token}` } });

/** 600 aircraft seen today, one or two entries each; plus one seen 150 times that stopped coming three weeks ago. */
const RECENT = 600;
const FREQUENT = { icao24: "ffff01", entries: 150 };

beforeAll(async () => {
  pg = await PGlite.create();
  await pg.exec(`create schema airintel_private;
    create table public.aircraft (id uuid primary key default gen_random_uuid(), icao24 text unique, registration text);
    create table public.aircraft_positions (id bigint primary key, aircraft_id uuid references public.aircraft(id), observed_at timestamptz, latitude double precision, longitude double precision, altitude_ft double precision, ground_speed_kt double precision, track_deg double precision, vertical_rate_fpm double precision, on_ground boolean);
    create table airintel_private.raw_observations (id bigint primary key, position_id bigint unique references public.aircraft_positions(id), payload jsonb not null);
    create table airintel_private.net_watch_areas (user_id uuid primary key);`);
  for (const file of ["0006_account_encounters", "0007_follow_me_and_control_circles"]) await pg.exec(readFileSync(new URL(`../db/migrations/${file}.sql`, import.meta.url), "utf8"));
  const seed = (user: string, icao: string, entries: string, newest: string) => pg.exec(`
    with a as (select ${icao} as icao24, ${entries} as n, ${newest} as newest from generate_series(1, ${icao.includes("i") ? RECENT : 1}) i),
    e as (insert into airintel_private.encounters (user_id, icao24, entered_at, last_seen_in_radius_at, closest_approach_nm, observation_count, center_latitude, center_longitude, radius_nm, source, algorithm_version)
      select '${user}', icao24, newest - (k - 1) * interval '1 hour', newest - (k - 1) * interval '1 hour' + interval '2 minutes', 2, 3, 40, -86, 6, 'sweep', 'netted-visits-v1' from a, generate_series(1, n) k returning 1)
    insert into airintel_private.user_aircraft_tallies (user_id, icao24, encounter_count, first_encountered_at, last_encountered_at, last_seen_in_radius_at, closest_approach_nm, last_observed_at, last_inside)
      select '${user}', icao24, n, newest - (n - 1) * interval '1 hour', newest, newest + interval '2 minutes', 2, newest, false from a;`);
  await seed(me, "lpad(to_hex(i), 6, '0')", "1 + i % 2", "now() - i * interval '1 minute'");
  await seed(me, `'${FREQUENT.icao24}'`, String(FREQUENT.entries), "now() - interval '21 days'");
  await seed(other, "'eeee01'", "40", "now()");
  await pg.exec(`insert into public.aircraft (icao24) values ('${FREQUENT.icao24}');
    insert into public.aircraft_positions (id, aircraft_id, observed_at) select k, id, now() - interval '40 days' + k * interval '1 minute' from public.aircraft, generate_series(1, 2) k;
    insert into airintel_private.raw_observations values (1, 1, '{"t":"OLD1"}'), (2, 2, '{"t":"C172"}');`);
}, 60_000);
afterAll(async () => { await pg?.close(); });

const log = async (sort = "") => nettedResponseSchema.parse(await (await get(`action=netted&lat=40&lon=-86&scope=log${sort}`)).json());
const TOTALS = { aircraft: RECENT + 1, entries: RECENT + RECENT / 2 + FREQUENT.entries };

describe("saved log larger than one response", () => {
  it("reports the size of the whole log beside the newest 500", async () => {
    const body = await log();
    expect(body).toMatchObject({ truncated: true, totals: TOTALS });
    expect(body.aircraft).toHaveLength(500);
    expect(body.aircraft.some((item) => item.icao24 === FREQUENT.icao24)).toBe(false);
  });

  it("ranks the whole log, so the most frequent visitor leads even when it was not seen lately", async () => {
    const body = await log("&sort=encounters");
    expect(body.aircraft[0]).toMatchObject({ icao24: FREQUENT.icao24, visitCount: FREQUENT.entries, aircraftTypeCode: "C172" });
    expect((await get("action=netted&lat=40&lon=-86&scope=log&sort=loudest")).status).toBe(400);
  });

  it("exports every aircraft and every entry across pages, for the caller only", async () => {
    const aircraft = [];
    let pages = 0;
    for (let after: string | null = ""; after !== null; pages += 1) {
      const page = logExportPageSchema.parse(await (await get(`action=log-export${after ? `&after=${after}` : ""}`)).json());
      expect(page.totals).toEqual(TOTALS);
      aircraft.push(...page.aircraft);
      after = page.nextAfter;
    }
    expect(new Set(aircraft.map((item) => item.icao24)).size).toBe(TOTALS.aircraft);
    expect(aircraft).toHaveLength(TOTALS.aircraft);
    expect(aircraft.every((item) => item.visits.length === item.visitCount)).toBe(true);
    expect(aircraft.some((item) => item.icao24 === "eeee01")).toBe(false);
    expect(pages).toBe(1); // under both page bounds
    const theirs = logExportPageSchema.parse(await (await get("action=log-export", "other")).json());
    expect(theirs).toMatchObject({ totals: { aircraft: 1, entries: 40 }, nextAfter: null });
  });

  it("splits pages between aircraft, never inside one, when a bound is reached", async () => {
    const bounds = { ...EXPORT_PAGE };
    Object.assign(EXPORT_PAGE, { entries: 100 });
    try {
      const seen: string[] = [];
      let entries = 0;
      for (let after: string | null = ""; after !== null;) {
        const page = logExportPageSchema.parse(await (await get(`action=log-export${after ? `&after=${after}` : ""}`)).json());
        seen.push(...page.aircraft.map((item) => item.icao24));
        entries += page.aircraft.reduce((sum, item) => sum + item.visits.length, 0);
        after = page.nextAfter;
      }
      expect(seen).toHaveLength(TOTALS.aircraft);
      expect(new Set(seen).size).toBe(TOTALS.aircraft);
      expect(entries).toBe(TOTALS.entries);
    } finally { Object.assign(EXPORT_PAGE, bounds); }
  });

  it("rejects a malformed page marker", async () => {
    expect((await get("action=log-export&after=zz'--")).status).toBe(400);
  });
});
