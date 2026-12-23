# AIRIntel

AIRIntel (AirRoute Intelligence) is an evidence-based live and historical aircraft analysis platform. Phase One establishes the Leaflet/Mapbox UI, strict aircraft observation contract, provider-neutral gateway boundary, and secured PostGIS foundation on Neon.

## Real-data policy

This repository contains no simulated or mock aircraft. Without approved Mapbox and aircraft-provider configuration, the application shows honest configuration-required states.

## App overview (mobile-first)

- **Navigation:** bottom tab bar on phones (Map · Aircraft · Netted · History · Saved · More), left sidebar on screens ≥ 1024 px, where Map and Aircraft each use the full width and the other tabs sit beside the map. The phone's Back button moves between tabs and closes the Netted log; pages can be bookmarked (`#/aircraft`, `#/history/a1b2c3`). URLs carry only the tab and an aircraft's ICAO code, never a location or account. Safe-area aware (`viewport-fit=cover`), 16 px inputs (no iOS zoom), ≥ 44 px touch targets, no horizontal scrolling down to 360 px.
- **My location & radius (More tab):** defaults to a **7 statute-mile** radius (`WATCH_RADIUS_MI = 7`, ≈ 6.08 NM) around `VITE_DEFAULT_CENTER_LAT/LON`. Tap **Use my current location** to ask the browser for geolocation (never requested automatically), or enter coordinates manually. Signed out, the choice is stored only in this browser. Signed in, it is also saved to your account.
- **Map ("where is everything"):** the full-width live map. Its legend counts the aircraft drawn inside the radius and those nearby outside it.
- **Aircraft ("what is it, what is it doing"):** one flight strip per aircraft in the radius now: a mini scope, call sign, type and registration as broadcast, distance and direction, altitude and climb, speed and heading, and times netted. Missing values stay Unknown. Aircraft seen in the last hour but not inside now are listed separately and never counted.
- **One count:** "in radius now" comes only from the live feed, so it is the same signed in or signed out for the same location.
- **Netted aircraft:** every aircraft observed inside your radius, with an **entry counter** (how many separate times it came inside), first/last seen, closest approach and a sourced description (registration, provider type code, FAA registry make/model/owner and documented operator when available — otherwise Unknown). Computed server-side from real recorded observations by `GET /api/history?action=netted&lat&lon&radiusMi&hours` (JWT + `history` grant). See [`docs/netted-aircraft.md`](docs/netted-aircraft.md).
- **Live recording:** when a signed-in user with the `history` grant has the app open, the live gateway writes the real adsb.lol observations it returns through the existing flight recorder, so new aircraft appear in the Netted log. Anonymous viewers never cause writes.

## Mapbox setup

AIRIntel keeps Leaflet as the map engine and uses Mapbox Static Tiles as the basemap. The browser requires a **public Mapbox access token** beginning with `pk.`. Never use or commit a Mapbox secret token in frontend configuration.

Two setup paths are supported:

1. **Local browser setup:** Open **Map settings** in the live map, enter a public `pk.` token and a style such as `mapbox/streets-v12`, then save. The values are stored only in that browser's local storage.
2. **Deployment/environment setup:** Set `VITE_MAPBOX_ACCESS_TOKEN` and `VITE_MAPBOX_STYLE` in the deployment environment. Do not commit real credentials to this repository.

Accepted style input includes either `username/style-id` or `mapbox://styles/username/style-id`. The Leaflet Static Tiles integration currently cannot use Mapbox Standard/Standard Satellite; use a supported published classic/custom style such as `mapbox/streets-v12` or an eligible Mapbox Studio style.

## Stack

React + Vite + strict TypeScript (browser) · Hono API in `server/` (Vercel function via `api/index.ts`; also Neon Function, Cloud Run or any Node host) · **Neon** Postgres/PostGIS · **Neon Auth** (Managed Better Auth) · raw SQL via `pg` (no ORM) · Zod contracts.

| Concern | Where |
| --- | --- |
| Database schema | `db/migrations/*.sql` (run with `npm run db:migrate`) |
| Auth (sign-up/in, sessions, JWTs) | Neon Auth; browser client in `src/lib/auth.ts`, JWT verification in `server/auth.ts` |
| API (history, profile, aircraft, satellites) | `server/` (entry `functions/api.ts`, declared in `neon.ts`) |
| Who may call protected routes | `airintel_private.access_grants` (manage with `npm run access:grant`) |

## Set up Neon

1. **Create a Neon project** at <https://console.neon.tech>. Pick an AWS region that supports Neon Functions (`aws-us-east-2`, `aws-us-east-1`, `aws-eu-central-1` or `aws-ap-southeast-1`) if you want Neon to host the API.
2. **Install and link the CLI** (`npm i -g neon`, `neon auth`, then `neon link` in this folder). `neon link` writes `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and, once Auth is enabled, `NEON_AUTH_BASE_URL` / `NEON_AUTH_JWKS_URL` to `.env.local` (git-ignored). Without the CLI, copy the same values from the Console (**Connect** and **Auth → Configuration**) into `.env.local` using `.env.example` as the template.
3. **Enable Neon Auth.** `neon deploy` reads `neon.ts` (`auth: true`) and enables Managed Better Auth on the branch, or enable it in Console → **Auth**. Add your deployed app origin(s) under **Auth → Configuration → Domains** (`neon neon-auth domain add https://your-app.example`); `localhost` is pre-approved.
4. **Apply the schema:** `npm run db:migrate` (idempotent; applies `db/migrations/*` once and re-applies `db/repeatable/*` every run). Requires PostGIS and pgcrypto, both available on Neon.
5. **Run locally:** `npm run api:dev` (API on <http://localhost:8787>) and `npm run dev` (UI on <http://localhost:5173>), with `VITE_NEON_AUTH_URL`, `VITE_HISTORY_API_URL=http://localhost:8787/history` and `VITE_PROFILE_API_URL=http://localhost:8787/aircraft-profile` set in `.env.local`.
6. **Create an account** in the UI (Sign in → Need an account?), then grant yourself access:
   `npm run access:grant -- --email you@example.com --scope history --scope profile`
   (`history` = recorded-aircraft search/replay/analytics, `profile` = FAA-registry-backed profiles).
7. **Deploy the API:** `ALLOWED_ORIGINS=https://your-app.example neon deploy` publishes the `api` Neon Function (`DATABASE_URL`, `NEON_AUTH_*` are injected). Put its invocation URL (`neon functions get api`) into `VITE_HISTORY_API_URL` (`<url>/history`), `VITE_PROFILE_API_URL` (`<url>/aircraft-profile`) and `VITE_AIRCRAFT_API_URL` (`<url>/aircraft-nearby`) and rebuild the UI. For Cloud Run, set the same values as the `_VITE_*` substitutions in the Cloud Build trigger (`cloudbuild.yaml`).

Neon remains the structured-data/auth backend. Vercel Blob is now used separately for authenticated evidence-image storage. See `docs/neon-migration.md` for the Supabase → Neon mapping and remaining database decisions.

## Local setup

```powershell
npm install
Copy-Item .env.example .env.local   # then fill in the Neon values (see "Set up Neon")
npm run db:migrate
npm run api:dev     # terminal 1
npm run dev         # terminal 2
```

Configure only browser-safe values in `VITE_*`. Aircraft-provider credentials, `DATABASE_URL` and other server values belong in the API's environment (Neon Function env / `.env.local` for local runs), never in a `VITE_*` variable.


## Vercel Blob evidence uploads

AIRIntel can upload authenticated JPEG, PNG, and WebP evidence images to the Vercel Blob store connected to the Vercel project.

- SDK: `@vercel/blob`
- Upload endpoint: `POST /api/evidence/upload?filename=<name>`
- View endpoint: `GET /api/evidence/view?pathname=<blob pathname>`
- Uploads require Neon Auth plus the existing `history` access grant.
- Server-upload limit is intentionally 4 MB. Use Vercel Blob client uploads later for larger images/video.
- Set `BLOB_ACCESS=private` or `public` to match the Blob store's access mode. Private is recommended for investigation evidence.
- New Vercel-connected Blob stores can authenticate from Vercel Functions through OIDC; do not expose Blob write credentials through a `VITE_` variable.

For local development, link the project with the Vercel CLI and pull its environment when Blob credentials are needed:

```bash
vercel link
vercel env pull .env.local
```

## Verification

A dev-only layout harness (`npm run dev`, then open `/e2e/harness.html?view=aircraft|netted`) renders the list components with clearly labeled synthetic **test fixtures**. It is not part of `vite build` and must never be deployed.


```powershell
npm run typecheck
npm test
npm run build
npm run e2e
```

`npm run e2e` drives the production build in a real browser at phone and desktop sizes, signed out and signed in (first time: `npx playwright install chromium`). `e2e/fake-backend.ts` answers every request with labelled test data that must satisfy the app's own schemas, so no aircraft provider, API or account is ever contacted. Every test also fails on a page error, a Content-Security-Policy block, an unexpected request or sideways scrolling. CI runs it on every push.

`npm test` also runs `server/neon.integration.test.ts` when `TEST_DATABASE_URL` (a **throwaway** Neon branch) and `TEST_NEON_AUTH_BASE_URL` are set; it applies the migrations, signs real users up through Neon Auth and exercises every protected route. Without them those 6 tests are skipped.

## Phase One status

- React, Vite, strict TypeScript, Leaflet, TanStack Query, and Zod foundation
- Mapbox Static Tiles basemap with local setup dialog and environment-variable support
- Canonical observation and radius-query validation
- Provider-neutral interface and safe browser gateway client
- Explicit provider-unconfigured, empty, refresh, and error states
- Phase 1 PostGIS migration with RLS and server-only ingestion
- Phase 2 authenticated registration/ICAO24/callsign search, atomic recorder transaction, 24-hour spatial replay, and per-source gap handling
- Phase 3 groundwork for authenticated aircraft-profile contracts, FAA storage boundaries, owner/operator separation, and per-source statistics; real FAA import and public profile deployment remain gated

The readsb aircraft feeds listed in `docs/provider-onboarding.md` are onboarded; OpenSky and other new providers remain gated.

Phase Two implementation details and deployment gates are documented in `docs/phase-two-flight-recorder.md`.


## Always-on net

AIRIntel logs every entry into your radius even when the app is closed: the app saves your watch area (More → **Keep netting when app is closed**) and a scheduled call to `/api/net/sweep` (GitHub Actions every 5 min by default, 1 min on Vercel Pro or an external pinger) fetches real aircraft and records them. Required: run migration `0005`, set `CRON_SECRET` (server-only), add the `AIRINTEL_SWEEP_URL` and `CRON_SECRET` GitHub secrets. Details, env variables and retention: [`docs/netted-aircraft.md`](docs/netted-aircraft.md). Pre-launch list: [`docs/deploy-checklist.md`](docs/deploy-checklist.md). `npm run env:check` validates your server environment.

## Deploying to Vercel

See [`docs/deploy-checklist.md`](docs/deploy-checklist.md). The SPA and the API ship as one Vercel project: `vercel.json` builds the Vite app and rewrites `/api/*` to `api/index.ts` (the Hono app). Set `VITE_*_API_URL` to the relative paths `/api/history`, `/api/aircraft-profile` and `/api/aircraft-nearby`.


## Encounter replay and intelligence

Each saved entry offers **Replay this encounter**, opening History with a selectable encounter and up to ten minutes
of retained approach/departure on each side (maximum 24 hours per request). Play/pause, previous/next, timestamp
scrubbing and 1×/10×/30×/60× playback use actual recorded samples, preserving source boundaries and reception gaps.
History shows the map on phones as well as desktops. Tracks refresh while the app is visible; cached tracks stay
visible when refresh fails. The saved entry center is used when known; a moving follow-me center may differ later.

Foreground provider queries collect a context radius of 3× the watch radius, capped at 100 NM. Recording still
requires a valid JWT and history grant, and the inner recording radius remains capped at 50 NM. Only aircraft
inside the inner radius appear in the public live list; outside observations are recorded to identify exits,
approach, departure and subsequent re-entry. Sweeps retain their existing configurable margin (default 2×).
Coverage outside those query circles, between sweeps, after retention expiry, or during outages is unknown.

The encounter-intelligence disclosure reports type frequency among distinct typed aircraft in the loaded log.
“Uncommon” means at most 5% in a sample of at least 20 typed aircraft, not worldwide rarity. Military database
flags are sourced classifications, not mission evidence. Behavioral reasons retain their evidence labels;
surveillance likelihood stays Unknown without independent supporting evidence. No new dependencies are required.
