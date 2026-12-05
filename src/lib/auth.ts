import { createAuthClient, isAuthApiError } from "@neon/auth";
import { BetterAuthVanillaAdapter } from "@neon/auth/vanilla/adapters";

const createClient = (url: string) => createAuthClient(url, { adapter: BetterAuthVanillaAdapter() });
export type NeonAuthClient = ReturnType<typeof createClient>;

let client: NeonAuthClient | null | undefined;

/**
 * Picks the Neon Auth URL: VITE_NEON_AUTH_URL wins, otherwise SERVERSIDE_NEON_VITE_NEON_AUTH_URL (the name the
 * Vercel Neon integration uses). Blank values count as unset.
 */
export function pickNeonAuthUrl(plain: string | undefined, prefixed: string | undefined): string | undefined {
  return plain?.trim() || prefixed?.trim() || undefined;
}

/**
 * Neon Auth (Managed Better Auth) browser client, or null when neither VITE_NEON_AUTH_URL nor
 * SERVERSIDE_NEON_VITE_NEON_AUTH_URL is configured. Both are referenced statically so Vite inlines them at build
 * time (SERVERSIDE_NEON_VITE_ is exposed through `envPrefix` in vite.config.ts).
 */
export function getAuthClient(): NeonAuthClient | null {
  if (client !== undefined) return client;
  const url = pickNeonAuthUrl(import.meta.env.VITE_NEON_AUTH_URL, import.meta.env.SERVERSIDE_NEON_VITE_NEON_AUTH_URL);
  client = url ? createClient(url) : null;
  return client;
}

let cached: { token: string; expiresAtMs: number } | null = null;
let authGeneration = 0;

function jwtExpiryMs(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number };
    return typeof payload.exp === "number" ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/** Forget the cached token (call after sign-in or sign-out). */
export function clearAccessToken() {
  authGeneration++;
  cached = null;
}

const isJwt = (value: unknown): value is string => typeof value === "string" && value.split(".").length === 3;

/**
 * The SDK routes any URL containing "/token" through its getSession hooks. While its in-memory session cache is warm
 * (right after sign-in, or for up to ~15 minutes after any getSession call) a plain `$fetch("/token")` is answered
 * from that cache with `{ session, user }` and never reaches the network, so `data.token` is missing and a signed-in
 * user looked signed out. The SDK's own X-Force-Fetch header (stripped before the request is sent) skips that cache.
 */
const FORCE_FETCH_HEADER = "X-Force-Fetch";

async function fetchAccessToken(auth: NeonAuthClient): Promise<string | null> {
  // Documented route first: getSession() puts the session's JWT in data.session.token (from the set-auth-jwt header).
  const session = await auth.getSession();
  const sessionToken = session.data?.session?.token;
  if (isJwt(sessionToken) && jwtExpiryMs(sessionToken) - Date.now() > 60_000) return sessionToken;
  // Otherwise ask the managed JWT route directly. The SDK's 0.8.2 vanilla declarations omit the inferred `token()`
  // method, so use its public typed fetch, which keeps Neon's configured credentials and error handling.
  try {
    const { data } = await auth.$fetch<{ token: string }>("/token", { method: "GET", headers: { [FORCE_FETCH_HEADER]: "true" } });
    return isJwt(data?.token) ? data.token : null; // a JWT, never the opaque session id
  } catch (error) {
    // Only an expired/missing session is equivalent to signed out. Network/server errors must remain observable.
    if (isAuthApiError(error) && error.status === 401) return null;
    throw error;
  }
}

/**
 * Returns a short-lived (15 minute) Neon Auth JWT for the signed-in user, or null when signed out.
 * The API gateway verifies the JWT against the Neon Auth JWKS, so the browser never holds a database credential.
 * The token is reused until ~1 minute before it expires. If sign-in or sign-out happens while a request is in
 * flight, the stale answer is discarded and the token is fetched again for the new session.
 */
export async function getAccessToken(): Promise<string | null> {
  const auth = getAuthClient();
  if (!auth) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (cached && cached.expiresAtMs - Date.now() > 60_000) return cached.token;
    const generation = authGeneration;
    const token = await fetchAccessToken(auth);
    if (generation !== authGeneration) continue;
    cached = token ? { token, expiresAtMs: jwtExpiryMs(token) } : null;
    return token;
  }
  return null;
}
