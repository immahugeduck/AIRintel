# AIRIntel Phase 0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax.

**Goal:** Establish a truthful, reproducible production baseline, advisory cost warnings, and acceptance gates for encounter analytics.
**Architecture:** Read-only provider/Vercel/Neon telemetry first, then a bounded authenticated health view from existing data. Preserve existing sweep and recorder.
**Tech Stack:** React 19, Vite 7, Hono, strict TS, Zod, Vitest, Neon PostGIS, Vercel.
**Spec:** docs/superpowers/specs/2026-12-04-intelligence-platform-design.md

## Global constraints
No automatic shutdowns, destructive retention, paid service, new dependency or lockfile change. No simulated production data: missing data Unknown. In-house only. Existing auth/access-grant boundaries, explicit provenance/units, mobile 360px/44px controls. No production migration without backup and rollout authorization.

## Task 1 — Read-only baseline (started/completed checks)
- [x] Identify actual Vercel ai-rintel and Neon damp-lake-36253388; verify production-target and live /api/health: HTTP 200, build ebca83a, database/auth/provider config true, current net writer, completed sweep age 155 sec.
- [x] Count aircraft_positions, distinct aircraft, encounters, recent observations, provider identity; detect duplicate (source_id, provider_record_id) groups and future timestamps. See baseline below.
- [x] Inspect sweep state, enabled watch areas, approach/departure and one-sample encounter rates.
- [x] Measure Neon branch size and December usage, Vercel runtime grouped logs; attempt billing read.
- [ ] Diagnose preview ERROR deployment dpl_821kiBACtuTJk5Gs1au8j9D7JjXX (build events returned none); production target dpl_9av4UH5bvhdkGKaYQskvD4FG8esb READY and live endpoint healthy. Do not roll back working production due to preview error.
- [ ] Verify authenticated recording, replay, permission denial and reception-gap behavior using retained real samples and account/preview authorization; no artificial production traffic or forced sweeps.
- [ ] Verify live provider freshness, failover outcomes and 7/30-day successful/partial/failed sweep history; existing state is latest-only, so do not infer full coverage.
- [ ] Reconcile invoice cost from project-attributed provider metrics; Vercel billing endpoint returned Plan not found. Mapbox/Blob invoice and full costs Unknown.

## Task 2 — Advisory health and cost readout
Files to create: src/domain/health-baseline.ts, src/domain/health-baseline.test.ts; inspect existing server health route and src/App.tsx More/NetControl before wiring. No new endpoint or schema until existing API shape is verified.
- [ ] Test pure advisory function evaluateBudget(projectedUsd: number | null): 'unknown'|'normal'|'warning'|'over-target'; null/non-finite/negative -> unknown; 2.99 normal, 3 warning, 4.99 warning, 5 over-target. Unknown is never zero. Test valid values and boundary cases.
- [ ] Confirm test fails; implement existing-stack pure function, run targeted Vitest.
- [ ] Test health display for missing provider/billing data, failed/partial sweeps distinct from no aircraft, stale check timestamps, units, and keyboard/mobile readability. Wire into existing authenticated health presentation after identifying exact route/component; do not expose account locations or sensitive billing on public /api/health.
- [ ] Verify read-only warning never disables collection, changes settings or triggers a purge; run npm run typecheck, npm test, npm run build; report skipped tests separately.
- [ ] Review preview and open PR; no changes to production until checks and rollout path verified.

## Task 3 — Review Later capture (separate early feature)
See master design Phase 0.5. Existing src/App.tsx temporary pinned paths (MAX_PINNED_PATHS=3) are comparison-only, not durable bookmarks. Inspect src/components/SelectedDock, AircraftList, NettedPanel, NettedDrawer, src/api/history and actual Hono history routes before new API work. Design per-account durable star/tag records using existing history grants, actual aircraft/encounter key, optional user notes separate from calculated evidence; no additional polling. Implement test-first in a separate feature branch after baseline; migration additive, RLS and zero direct browser access. Confirm persistence, cross-account denial, duplicate toggles, unstar, offline errors and replay links. Avoid treating user tags as score labels. No production migration in this baseline audit.

## Baseline: 2026-12-04 00:30 EST (approx; queries taken across a few minutes)
- 295,231 positions, 10,671 distinct recorded aircraft IDs; oldest 2026-10-12, 7,515 positions in preceding 24h; zero samples > received_at + 1 minute. No duplicate provider-record groups.
- 24,944 encounters, 7,507 distinct encounter ICAO24, 24,909 closest timestamps. Later query 24,947 total, 6,442 single-sample (~25.8%), 13,874 with recorded approach boundary, 19,263 departure boundary. Never combine denominators from different instants as one exact snapshot.
- Provider grouped query: adsb_lol 282,550 samples (6,482 recent 24h), adsb_fi 12,690 (1,032 recent 24h). Airplanes.live configured but no recorded group found. Not evidence of failure or lack of aircraft.
- Both watch areas enabled, completed last sweep polled 2 areas and inserted 7 observations; last purge null. Vercel 50m grouped logs showed 56 info entries, no error group returned; not a guarantee of zero errors.
- Neon main logical size 1,076,109,312 bytes (~1.08 GB decimal); 3 branches including documentation preview and historical Sky Net branch. Table+index bytes: FAA registry raw 315,318,272; raw observations 307,486,720; aircraft positions 225,853,440. These are estimates of physical relation allocation, not billed storage.
- Dec 1–3 UTC compute: 15,265 + 16,887 + 16,022 CU-seconds = 48,174 / 3600 = 13.38 CU-hours; public transfer 442,031,692 bytes (~442 MB). Dollar charges Unknown. Shared legacy Sky Net tables exist; one enabled legacy monitor row observed, no change made; enabled flag alone does not establish active writes.
- Main logical size and row count are current snapshots, not an observed growth rate. Measure daily deltas before projecting.
- User approved $3 and $5 advisory warnings; no automatic shutdowns. No database writes, purges or sweep configuration changes performed during this audit.

## Review focus
Single sample cannot support geometry; unknown cost never zero; expired coverage cannot become ordinary behavior; no fresh sweep cannot be interpreted as empty airspace; user review tags cannot alter score or be shared across users. Test these at owning task. 
