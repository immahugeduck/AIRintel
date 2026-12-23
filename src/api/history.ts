import { replayWindowSchema, type ReplayWindow } from "../domain/replay";
import { aircraftSearchResponseSchema, nearbyAircraftResponseSchema, routeSummaryResponseSchema, trackResponseSchema, trackInsightsResponseSchema, type NearbyAircraftQuery, type RouteSummaryQuery, type TrackInsightsQuery } from "../domain/aircraft";
import { historyApiEndpoint, resolveApiUrl } from "../lib/api-url";
import { getAccessToken, getAuthClient } from "../lib/auth";
import { logExportPageSchema, nettedQuerySchema, nettedResponseSchema, type LogTotals, type NettedAircraft, type NettedSort } from "../domain/netted";
import { AccessDeniedError, AuthenticationRequiredError, ProviderNotConfiguredError } from "../providers/contracts";

const endpoint = () => historyApiEndpoint();

class HistoryGatewayError extends Error {
  constructor(readonly status: number, readonly retryAfterSeconds: number | null) { super(`History gateway returned ${status}`); }
}

async function getJson(url: URL, signal?: AbortSignal) {
  if (!getAuthClient()) throw new ProviderNotConfiguredError();
  const token = await getAccessToken();
  if (!token) throw new AuthenticationRequiredError();
  const response = await fetch(url, { ...(signal ? { signal } : {}), headers: { Accept: "application/json", Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string } | null;
    if (response.status === 401) throw new AuthenticationRequiredError();
    if (response.status === 403 && body?.error === "history_access_denied") throw new AccessDeniedError("history");
    if (response.status === 503 && body?.error === "database_not_configured") throw new ProviderNotConfiguredError();
    throw new HistoryGatewayError(response.status, Number(response.headers.get("Retry-After")) || null);
  }
  return response.json() as Promise<unknown>;
}

export async function searchAircraft(search: string, signal?: AbortSignal) {
  const normalized = validateHistorySearch(search);
  const url = resolveApiUrl(endpoint());
  url.searchParams.set("action", "search");
  url.searchParams.set("q", normalized);
  return aircraftSearchResponseSchema.parse(await getJson(url, signal));
}

export function validateHistorySearch(search: string) {
  const normalized = search.trim();
  if (normalized.length < 2 || normalized.length > 24) throw new Error("Search must contain 2–24 characters");
  if (!/^[a-zA-Z0-9-]+$/.test(normalized)) throw new Error("Search contains unsupported characters");
  return normalized;
}

export async function fetchRecentTrack(icao24: string, signal?: AbortSignal, window?: ReplayWindow) {
  const normalized = icao24.trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(normalized)) throw new Error("ICAO24 must be six hexadecimal characters");
  const url = resolveApiUrl(endpoint());
  url.searchParams.set("action", "track");
  url.searchParams.set("icao24", normalized);
  url.searchParams.set("hours", "24");
  if (window) {
    const safe = replayWindowSchema.parse(window);
    url.searchParams.set("start", safe.start);
    url.searchParams.set("end", safe.end);
  }
  return trackResponseSchema.parse(await getJson(url, signal));
}

export async function fetchTrackInsights(query: TrackInsightsQuery, signal?: AbortSignal) {
  const normalized = query.icao24.trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(normalized)) throw new Error("ICAO24 must be six hexadecimal characters");
  const url = resolveApiUrl(endpoint());
  url.searchParams.set("action", "insights");
  url.searchParams.set("icao24", normalized);
  url.searchParams.set("hours", String(Math.min(72, Math.max(1, query.hours ?? 24))));
  return trackInsightsResponseSchema.parse(await getJson(url, signal));
}

export async function fetchRouteSummary(query: RouteSummaryQuery, signal?: AbortSignal) {
  const normalized = query.icao24.trim().toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(normalized)) throw new Error("ICAO24 must be six hexadecimal characters");
  const url = resolveApiUrl(endpoint());
  url.searchParams.set("action", "route-summary");
  url.searchParams.set("icao24", normalized);
  url.searchParams.set("hours", String(Math.min(72, Math.max(1, query.hours ?? 24))));
  return routeSummaryResponseSchema.parse(await getJson(url, signal));
}

export async function fetchNearbyAircraft(query: NearbyAircraftQuery, signal?: AbortSignal) {
  const safeQuery = {
    latitude: query.latitude,
    longitude: query.longitude,
    radiusNm: query.radiusNm,
  };
  const url = resolveApiUrl(endpoint());
  url.searchParams.set("action", "nearby");
  url.searchParams.set("lat", String(safeQuery.latitude));
  url.searchParams.set("lon", String(safeQuery.longitude));
  url.searchParams.set("radiusNm", String(Math.min(100, Math.max(1, safeQuery.radiusNm))));
  if (query.hours != null) url.searchParams.set("hours", String(Math.min(72, Math.max(1, query.hours))));
  return nearbyAircraftResponseSchema.parse(await getJson(url, signal));
}

/** Aircraft netted inside the watch radius with their visit counters (server-computed from recorded observations). */
export async function fetchNettedAircraft(query: { latitude: number; longitude: number; radiusMi: number; hours?: number; scope?: "window" | "log"; sort?: NettedSort }, signal?: AbortSignal) {
  const safe = nettedQuerySchema.parse({ lat: query.latitude, lon: query.longitude, radiusMi: query.radiusMi, hours: query.hours, scope: query.scope, sort: query.sort });
  const url = resolveApiUrl(endpoint());
  url.searchParams.set("action", "netted");
  url.searchParams.set("lat", String(safe.lat));
  url.searchParams.set("lon", String(safe.lon));
  url.searchParams.set("radiusMi", String(safe.radiusMi));
  url.searchParams.set("hours", String(safe.hours));
  if (safe.scope !== "window") url.searchParams.set("scope", safe.scope);
  if (safe.sort !== "recent") url.searchParams.set("sort", safe.sort);
  return nettedResponseSchema.parse(await getJson(url, signal));
}

/**
 * The account's whole saved log with every entry, for export. Fails rather than returning part of it: a file that
 * silently lacks aircraft reads as a complete record.
 */
export async function fetchFullLog(onProgress?: (loadedEntries: number, totals: LogTotals) => void, signal?: AbortSignal): Promise<NettedAircraft[]> {
  const aircraft: NettedAircraft[] = [];
  let expected: LogTotals | null = null;
  let entries = 0;
  let retries = 0;
  for (let after: string | null = ""; after !== null;) {
    const url = resolveApiUrl(endpoint());
    url.searchParams.set("action", "log-export");
    if (after) url.searchParams.set("after", after);
    let page;
    try {
      page = logExportPageSchema.parse(await getJson(url, signal));
    } catch (error) {
      if (!(error instanceof HistoryGatewayError) || error.status !== 429 || retries >= 3) throw error;
      retries += 1;
      await new Promise((resolve) => setTimeout(resolve, Math.min(60, error.retryAfterSeconds ?? 20) * 1_000));
      continue;
    }
    expected ??= page.totals;
    aircraft.push(...page.aircraft);
    entries += page.aircraft.reduce((sum, item) => sum + item.visits.length, 0);
    onProgress?.(entries, expected);
    after = page.nextAfter;
  }
  if (expected && (aircraft.length < expected.aircraft || entries < expected.entries)) throw new Error("The export came back incomplete, so no file was saved.");
  return aircraft;
}
