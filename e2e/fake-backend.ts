import { readFileSync } from "node:fs";
import type { Page, Route } from "@playwright/test";
import type { z } from "zod";
import { aircraftResponseSchema, nearbyAircraftResponseSchema, routeSummaryResponseSchema, trackInsightsResponseSchema, trackResponseSchema } from "../src/domain/aircraft";
import { distanceNm } from "../src/domain/geometry";
import { controlAreasResponseSchema, watchAreaResponseSchema } from "../src/domain/net";
import { coverageResponseSchema, summarizeCoverage, type CoveragePeriod } from "../src/domain/net-coverage";
import { logExportPageSchema, nettedResponseSchema } from "../src/domain/netted";
import { aircraftProfileSchema } from "../src/domain/profile";
import { reviewPageSchema } from "../src/domain/review";
import { milesToNm } from "../src/domain/units";

/**
 * TEST DATA ONLY. Every aircraft, account and position here is invented for the browser tests, labelled TEST, and never
 * shipped: nothing under e2e/ is part of the app's build. Each answer is checked against the app's own schemas before
 * it is sent, so this stand-in cannot quietly drift away from the real API.
 */

export const DEFAULT_CENTER = { latitude: 39.7684, longitude: -86.1581 };
export const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const AIRCRAFT_ID = "22222222-2222-4222-8222-222222222222";
const AUTH_HOST = "auth.e2e-test.neon.tech";

export type TestAircraft = { icao24: string; callsign: string; milesNorth: number; from?: { latitude: number; longitude: number } };
export type TestVisit = { id: string; minutesAgo: number };
export type TestLogEntry = TestAircraft & { visitCount: number; visits: TestVisit[] };

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const place = ({ milesNorth, from = DEFAULT_CENTER }: TestAircraft) => ({ latitude: from.latitude + milesToNm(milesNorth) / 60, longitude: from.longitude });
const jwt = () => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ sub: ACCOUNT_ID, exp: Math.floor(Date.now() / 1000) + 86_400 })}.test`;
};

/** The deployed security policy, so a change that production would block fails here too. */
const contentSecurityPolicy = (() => {
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as { headers: { headers: { key: string; value: string }[] }[] };
  const policy = config.headers.flatMap((rule) => rule.headers).find((header) => header.key === "Content-Security-Policy")!.value;
  return policy.split(";").filter((directive) => !directive.includes("upgrade-insecure-requests")).join(";"); // tests run on http://localhost
})();

export class FakeBackend {
  signedIn = false;
  feedDown = false;
  /** What is in the sky now. The feed answers for whichever circle the app asks about, like the real one. */
  sky: TestAircraft[] = [];
  /** Already recorded for the account, with how long ago. */
  recorded: (TestAircraft & { minutesAgo: number })[] = [];
  /** The account's whole saved log, most recently seen first. */
  netted: TestLogEntry[] = [];
  /** Aircraft per answer, like the real API's 500. */
  logLimit = 500;
  accountArea: { latitude: number; longitude: number; radiusMi: number } | null = null;
  listening: CoveragePeriod[] = [{ startedAt: minutesAgo(3_000), endedAt: minutesAgo(0) }];
  /** Circles the live feed was asked about, newest last. */
  readonly asked: { latitude: number; longitude: number }[] = [];
  /** Anything the tests did not expect; a test fails if this is not empty. */
  readonly problems: string[] = [];

  async install(page: Page) {
    page.on("pageerror", (error) => this.problems.push(`page error: ${error.message}`));
    await page.exposeFunction("__e2eBlocked", (what: string) => { this.problems.push(`blocked by the security policy: ${what}`); });
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => (window as unknown as { __e2eBlocked: (what: string) => void }).__e2eBlocked(`${event.violatedDirective} ${event.blockedURI}`));
    });
    await page.route("**/*", (route) => this.answer(route).catch((error: unknown) => {
      if (page.isClosed()) return;
      this.problems.push(`${route.request().url()}: ${error instanceof Error ? error.message : String(error)}`);
      return route.abort().catch(() => undefined);
    }));
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === AUTH_HOST) return this.auth(route, url);
    if (url.hostname === "fonts.googleapis.com") return route.fulfill({ contentType: "text/css", body: "" });
    if (url.hostname !== "localhost") throw new Error("unexpected outside request");
    if (url.pathname === "/api/aircraft-nearby") return this.live(route, url);
    if (url.pathname === "/api/history") return this.history(route, url);
    if (url.pathname === "/api/aircraft-profile") return this.profile(route, url);
    if (url.pathname.startsWith("/api/")) throw new Error("unexpected API request");
    if (request.resourceType() !== "document") return route.continue();
    const response = await route.fetch();
    return route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": contentSecurityPolicy } });
  }

  private send<Schema extends z.ZodType>(route: Route, schema: Schema, body: z.input<Schema>) {
    schema.parse(body);
    return route.fulfill({ json: body });
  }

  private auth(route: Route, url: URL) {
    const origin = route.request().headers()["origin"] ?? "http://localhost";
    const token = jwt();
    const headers = { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "access-control-allow-headers": "*, content-type, x-neon-client-info", "access-control-expose-headers": "set-auth-jwt", "set-auth-jwt": token };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.pathname.endsWith("/get-session")) {
      const at = minutesAgo(60);
      return route.fulfill({ headers, json: !this.signedIn ? null : {
        session: { id: "test-session", userId: ACCOUNT_ID, token: "test-opaque-token", expiresAt: minutesAgo(-1_440), createdAt: at, updatedAt: at },
        user: { id: ACCOUNT_ID, email: "test-account@example.com", name: "TEST ACCOUNT", emailVerified: true, createdAt: at, updatedAt: at },
      } });
    }
    if (url.pathname.endsWith("/token")) return this.signedIn ? route.fulfill({ headers, json: { token } }) : route.fulfill({ status: 401, headers, json: { message: "Unauthorized" } });
    throw new Error("unexpected sign-in request");
  }

  private observation(aircraft: TestAircraft) {
    return { provider: "e2e_test", icao24: aircraft.icao24, callsign: aircraft.callsign, registration: null, aircraftTypeCode: "TEST", ...place(aircraft), altitudeFt: 3_000, altitudeSource: "geometric" as const, groundSpeedKt: 120, trackDeg: 0, verticalRateFpm: 0, onGround: false, observedAt: minutesAgo(0), receivedAt: minutesAgo(0) };
  }

  private live(route: Route, url: URL) {
    if (this.feedDown) return route.fulfill({ status: 502, json: { error: "provider_upstream_failed" } });
    const center = { latitude: Number(url.searchParams.get("lat")), longitude: Number(url.searchParams.get("lon")) };
    const radiusNm = Number(url.searchParams.get("radiusNm"));
    this.asked.push(center);
    const within = this.sky.map((aircraft) => ({ point: this.observation(aircraft), away: distanceNm(center.latitude, center.longitude, place(aircraft).latitude, place(aircraft).longitude) }));
    return this.send(route, aircraftResponseSchema, {
      observations: within.filter(({ away }) => away <= radiusNm).map(({ point }) => point),
      contextObservations: within.filter(({ away }) => away > radiusNm && away <= radiusNm * 3).map(({ point }) => point),
      contextRadiusNm: radiusNm * 3, receivedAt: minutesAgo(0), sources: ["e2e_test"], recording: this.signedIn ? "recorded" : "not_signed_in",
    });
  }

  private logged(item: TestLogEntry, center: { latitude: number; longitude: number }) {
    return {
      icao24: item.icao24, callsign: item.callsign, registration: null, aircraftTypeCode: "TEST", visitCount: item.visitCount, firstSeenAt: minutesAgo(5_000), lastSeenAt: minutesAgo(1), closestApproachMi: item.milesNorth,
      visits: item.visits.map((visit) => ({ id: visit.id, enteredAt: minutesAgo(visit.minutesAgo), lastSeenInRadiusAt: minutesAgo(visit.minutesAgo - 2), closestMi: item.milesNorth, observationCount: 4, centerLatitude: center.latitude, centerLongitude: center.longitude, radiusMi: 7 })),
    };
  }

  private history(route: Route, url: URL) {
    const method = route.request().method();
    if (!route.request().headers()["authorization"]?.startsWith("Bearer ")) return route.fulfill({ status: 401, json: { error: "unauthorized" } });
    const action = url.searchParams.get("action");
    const number = (name: string) => Number(url.searchParams.get(name));
    const now = minutesAgo(0);
    const windowed = { windowStart: minutesAgo(1_440), windowEnd: now, receivedAt: now };
    const net = { state: "active" as const, lastSuccessAt: now, lastPolledAt: now, lastPollStatus: "ok", staleAfterMinutes: 15 };
    const icao24 = url.searchParams.get("icao24") ?? "";
    const totals = { aircraft: this.netted.length, entries: this.netted.reduce((sum, item) => sum + item.visits.length, 0) };
    const aircraft = { id: AIRCRAFT_ID, icao24, registration: null, firstSeenAt: minutesAgo(5_000), lastSeenAt: now };
    if (method === "GET" && action === "nearby") {
      return this.send(route, nearbyAircraftResponseSchema, {
        query: { latitude: number("lat"), longitude: number("lon"), radiusNm: number("radiusNm") }, receivedAt: now,
        matches: this.recorded.map((item) => ({ icao24: item.icao24, registration: null, callsign: item.callsign, ...place(item), observedAt: minutesAgo(item.minutesAgo), distanceNm: milesToNm(item.milesNorth), altitudeFt: 3_000, groundSpeedKt: 120, onGround: false })),
      });
    }
    if (method === "GET" && action === "netted") {
      const center = { latitude: number("lat"), longitude: number("lon") };
      const ranked = url.searchParams.get("sort") === "encounters" ? [...this.netted].sort((a, b) => b.visitCount - a.visitCount) : this.netted;
      return this.send(route, nettedResponseSchema, {
        query: { ...center, radiusMi: number("radiusMi"), radiusNm: milesToNm(number("radiusMi")), hours: number("hours"), visitGapMinutes: 10 }, ...windowed, algorithmVersion: "netted-visits-v1", truncated: ranked.length > this.logLimit, totals, net, source: "log",
        aircraft: ranked.slice(0, this.logLimit).map((item) => this.logged(item, center)),
      });
    }
    if (method === "GET" && action === "log-export") {
      const rest = [...this.netted].sort((a, b) => a.icao24.localeCompare(b.icao24)).filter((item) => item.icao24 > (url.searchParams.get("after") ?? ""));
      return this.send(route, logExportPageSchema, { aircraft: rest.slice(0, 1).map((item) => this.logged(item, DEFAULT_CENTER)), totals, nextAfter: rest.length > 1 ? rest[0]!.icao24 : null });
    }
    if (action === "watch-area" && (method === "GET" || method === "PUT")) {
      if (method === "PUT") this.accountArea = route.request().postDataJSON() as FakeBackend["accountArea"];
      return this.send(route, watchAreaResponseSchema, { watchArea: this.accountArea && { latitude: this.accountArea.latitude, longitude: this.accountArea.longitude, radiusMi: this.accountArea.radiusMi, enabled: true, followMe: false, createdAt: minutesAgo(5_000), updatedAt: minutesAgo(4_000) }, net, receivedAt: now });
    }
    if (method === "GET" && action === "control-areas") return this.send(route, controlAreasResponseSchema, { controlAreas: [], yourAircraftSeen: 0, windowDays: 7, receivedAt: now });
    if (method === "GET" && action === "coverage") return this.send(route, coverageResponseSchema, summarizeCoverage(this.listening, this.listening[0]?.startedAt ?? null, minutesAgo(number("hours") * 60), now));
    if (method === "GET" && action === "review" && url.searchParams.get("mode") === "marks") return route.fulfill({ json: [] });
    if (method === "GET" && action === "review") return this.send(route, reviewPageSchema, { items: [], hasMore: false });
    if (method === "GET" && action === "track") {
      const end = Date.parse(url.searchParams.get("end") ?? now);
      const points = [3, 2, 1].map((ago) => ({ ...this.observation({ icao24, callsign: "TEST TRACK", milesNorth: ago }), observedAt: new Date(end - ago * 60_000).toISOString(), receivedAt: new Date(end - ago * 60_000).toISOString() }));
      return this.send(route, trackResponseSchema, { aircraft, points, ...windowed, coverage: { returnedPoints: points.length, truncated: false, sources: ["e2e_test"] } });
    }
    if (method === "GET" && action === "insights") {
      const spread = { min: null, max: null, average: null };
      return this.send(route, trackInsightsResponseSchema, { aircraft, ...windowed, summary: { pointCount: 3, sourceCount: 1, altitudeFt: spread, groundSpeedKt: spread } });
    }
    if (method === "GET" && action === "route-summary") return this.send(route, routeSummaryResponseSchema, { aircraft, ...windowed, summary: { pointCount: 3, durationMinutes: 2, totalDistanceNm: 2, averageGroundSpeedKt: null, loiteringDetected: false, loiteringMinutes: 0 } });
    throw new Error(`unexpected history request (${method} ${action})`);
  }

  private profile(route: Route, url: URL) {
    const unknown = { value: null, evidenceLevel: "unknown" as const, status: "unknown" as const, source: "e2e_test", sourceRecordId: null, sourceEffectiveAt: null, matchMethod: null, limitations: [] };
    return this.send(route, aircraftProfileSchema, {
      aircraftId: AIRCRAFT_ID, icao24: url.searchParams.get("icao24") ?? "", observedRegistration: null, firstObservedAt: minutesAgo(5_000), lastObservedAt: minutesAgo(0),
      registryMatch: { status: "unmatched", unavailableReason: "no_exact_match", method: null, snapshotEffectiveAt: null, nNumber: unknown, manufacturer: unknown, model: unknown, serialNumber: unknown, registrationStatus: unknown, registeredOwner: unknown },
      operator: { documentedOperator: unknown, actualOperatorForFlight: "Unknown" }, statisticsBySource: [], encounters: null, receivedAt: minutesAgo(0),
    });
  }
}
