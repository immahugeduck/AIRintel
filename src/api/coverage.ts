import { coverageResponseSchema } from "../domain/net-coverage";
import { historyApiEndpoint, resolveApiUrl } from "../lib/api-url";
import { getAccessToken, getAuthClient } from "../lib/auth";
import { AccessDeniedError, AuthenticationRequiredError, ProviderNotConfiguredError } from "../providers/contracts";

/** Raised when the database has not had migration 0011 applied yet. */
export class CoverageNotMigratedError extends Error {
  constructor() {
    super("The listening log is not set up on the server yet (database migration 0011 has not been applied).");
    this.name = "CoverageNotMigratedError";
  }
}

/** When the always-on net was listening for the signed-in user over the last `hours`. */
export async function fetchCoverage(hours: number, signal?: AbortSignal) {
  if (!getAuthClient()) throw new ProviderNotConfiguredError();
  const token = await getAccessToken();
  if (!token) throw new AuthenticationRequiredError();
  const url = resolveApiUrl(historyApiEndpoint());
  url.searchParams.set("action", "coverage");
  url.searchParams.set("hours", String(hours));
  const response = await fetch(url, { ...(signal ? { signal } : {}), headers: { Accept: "application/json", Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null;
    if (response.status === 401) throw new AuthenticationRequiredError();
    if (response.status === 403 && payload?.error === "history_access_denied") throw new AccessDeniedError("history");
    if (response.status === 503 && payload?.error === "database_not_configured") throw new ProviderNotConfiguredError();
    if (response.status === 503 && payload?.error === "coverage_not_migrated") throw new CoverageNotMigratedError();
    throw new Error(`The listening log could not be loaded (server answered ${response.status}).`);
  }
  return coverageResponseSchema.parse(await response.json());
}
