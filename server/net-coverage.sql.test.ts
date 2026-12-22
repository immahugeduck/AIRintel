import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { QueryResultRow } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import type { Queryable } from "./db.js";
import { setLogSink } from "./logger.js";
import { noteCoverage, readCoverage, writeCoverage } from "./net-coverage.js";

// SYNTHETIC times and circles in an ephemeral WASM PostgreSQL instance with the real 0011 DDL.
let pg: PGlite;
const db: Queryable = { query: <Row extends QueryResultRow>(text: string, params?: readonly unknown[]) => pg.query<Row>(text, [...(params ?? [])]) as never };
const alice = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
const bob = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
const circle = (userId: string, extra = {}) => ({ userId, latitude: 40.123456789, longitude: -86, radiusMi: 7, ...extra });
const at = (second: number) => new Date(Date.UTC(2026, 11, 20, 0, 0, second));
const rows = async () => (await pg.query<{ user_id: string; seconds: number; sweeps: number }>("select user_id, extract(epoch from ended_at - started_at)::int as seconds, sweeps from airintel_private.net_coverage order by id")).rows;
const migration = (name: string) => readFileSync(new URL(`../db/${name}.sql`, import.meta.url), "utf8");

beforeAll(async () => {
  setLogSink(() => undefined);
  pg = await PGlite.create();
  await pg.exec("create schema airintel_private; create role authenticated; create role anonymous;");
  await pg.exec(migration("migrations/0004_access_grants"));
  await pg.exec(migration("migrations/0011_net_coverage"));
  await pg.exec(migration("migrations/0011_net_coverage")); // safe to re-run
  await pg.exec(migration("repeatable/R__lock_down_browser_roles"));
  await pg.query("insert into airintel_private.access_grants(user_id, scopes) values ($1, '{history}'), ($2, '{history}')", [alice, bob]);
}, 30_000);
beforeEach(async () => { await pg.exec("truncate airintel_private.net_coverage"); });
afterAll(async () => { await pg.close(); });

describe("writeCoverage", () => {
  it("extends one row while checks keep coming, up to 90 seconds apart", async () => {
    for (const second of [0, 32, 64, 154]) await writeCoverage(db, [circle(alice)], at(second));
    expect(await rows()).toEqual([{ user_id: alice, seconds: 154, sweeps: 4 }]);
  });
  it("starts a new row after a longer break", async () => {
    await writeCoverage(db, [circle(alice)], at(0));
    await writeCoverage(db, [circle(alice)], at(91));
    expect(await rows()).toEqual([{ user_id: alice, seconds: 0, sweeps: 1 }, { user_id: alice, seconds: 0, sweeps: 1 }]);
  });
  it("starts a new row when the circle moves or changes size, and does not revive the old one", async () => {
    await writeCoverage(db, [circle(alice)], at(0));
    await writeCoverage(db, [circle(alice, { latitude: 40.2 })], at(30));
    await writeCoverage(db, [circle(alice, { latitude: 40.2, radiusMi: 5 })], at(60));
    await writeCoverage(db, [circle(alice)], at(80));
    expect(await rows()).toHaveLength(4);
  });
  it("handles several owners in one check independently", async () => {
    await writeCoverage(db, [circle(alice)], at(0));
    await writeCoverage(db, [circle(alice), circle(bob)], at(30));
    expect(await rows()).toEqual([{ user_id: alice, seconds: 30, sweeps: 2 }, { user_id: bob, seconds: 0, sweeps: 1 }]);
  });
  it("never moves a stretch backwards when clocks disagree", async () => {
    await writeCoverage(db, [circle(alice)], at(60));
    await writeCoverage(db, [circle(alice)], at(58));
    expect(await rows()).toEqual([{ user_id: alice, seconds: 0, sweeps: 2 }]);
  });
});

describe("noteCoverage", () => {
  it("never throws and never waits on a stuck database", async () => {
    await expect(noteCoverage({ query: async () => { throw Object.assign(new Error("missing"), { code: "42P01" }); } }, [circle(alice)], at(0))).resolves.toBeUndefined();
    await expect(noteCoverage({ query: () => new Promise<never>(() => undefined) }, [circle(alice)], at(0), 20)).resolves.toBeUndefined();
  });
});

describe("reading coverage", () => {
  it("clips to the window and remembers when logging began", async () => {
    for (const second of [0, 60, 120, 600, 660]) await writeCoverage(db, [circle(alice)], at(second));
    const result = await readCoverage(db, alice, 1, at(660));
    expect(result).toMatchObject({ knownSince: at(0).toISOString(), windowMinutes: 60, knownMinutes: 11, coveredMinutes: 3, longestGapMinutes: 8 });
  });
  it("serves each account only its own log, without coordinates", async () => {
    await writeCoverage(db, [circle(alice)], new Date());
    const app = createApp({ db, adsb: null, allowedOrigins: new Set(["http://localhost"]), verifier: async (token) => (token === alice || token === bob ? { id: token, email: null } : null) });
    const get = (token: string, suffix = "") => app.request(`/history?action=coverage${suffix}`, { headers: { Origin: "http://localhost", Authorization: `Bearer ${token}` } });
    const own = await get(alice);
    expect(own.status).toBe(200);
    const text = await own.text();
    expect(JSON.parse(text).knownSince).not.toBeNull();
    expect(text).not.toMatch(/latitude|longitude|40\.12/);
    expect(await (await get(bob)).json()).toMatchObject({ knownSince: null, periods: [] });
    expect((await get("invalid")).status).toBe(401);
    for (const bad of ["&hours=0", "&hours=169", "&hours=abc"]) expect((await get(alice, bad)).status).toBe(400);
    expect((await get(alice, "&hours=168")).status).toBe(200);
  });
  it("says so when migration 0011 has not been applied", async () => {
    const missing: Queryable = { query: async (text: string) => { if (text.includes("access_grants")) return { rows: [{ allowed: true }] } as never; throw Object.assign(new Error("missing"), { code: "42P01" }); } };
    const app = createApp({ db: missing, adsb: null, allowedOrigins: new Set(["http://localhost"]), verifier: async () => ({ id: alice, email: null }) });
    const response = await app.request("/history?action=coverage", { headers: { Origin: "http://localhost", Authorization: "Bearer x" } });
    expect([response.status, await response.json()]).toEqual([503, { error: "coverage_not_migrated" }]);
  });
  it("is closed to browser roles", async () => {
    expect((await pg.query("select relrowsecurity from pg_class where oid = 'airintel_private.net_coverage'::regclass")).rows).toEqual([{ relrowsecurity: true }]);
    expect((await pg.query("select has_table_privilege('authenticated', 'airintel_private.net_coverage', 'select') as allowed")).rows).toEqual([{ allowed: false }]);
  });
});
