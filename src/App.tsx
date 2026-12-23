import { useQueries, useQuery } from "@tanstack/react-query";
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CoverageNotMigratedError, fetchCoverage } from "./api/coverage";
import { fetchFullLog, fetchRecentTrack } from "./api/history";
import { AircraftList } from "./components/AircraftList";
import { AccountSummary, AuthForm, AuthPanel } from "./components/AuthPanel";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { EvidenceUploadPanel } from "./components/EvidenceUploadPanel";
import { HistoryView, type HistorySearch } from "./components/HistoryView";
import { HistoryIcon, ListIcon, LogIcon, MapIcon, MoreIcon, NetIcon, PinIcon } from "./components/Icons";
import type { CoverageState } from "./components/CoveragePanel";
import { ControlCircles } from "./components/ControlCircles";
import { LocationPanel } from "./components/LocationPanel";
import { NetControl } from "./components/NetControl";
import { HealthBaselinePanel } from "./components/HealthBaselinePanel";
import { NettedDrawer } from "./components/NettedDrawer";
import { NettedPanel, type NettedState } from "./components/NettedPanel";
import { ReviewLater, ReviewStar, starIsBusy, useReviewChange, useReviewMarks } from "./components/ReviewLater";
import { reviewTargetKey, type ReviewTarget } from "./domain/review";
import { SelectedDock } from "./components/SelectedDock";
import type { MapPath } from "./components/LiveMap";
import { countRadiusVisits, toNettedDto } from "./domain/netted";
import { buildRadiusRows } from "./domain/radius-list";
import { coverageNotice } from "./domain/net-coverage";
import { VISIT_GAP_MINUTES, milesToNm } from "./domain/units";
import { useEncounterReplay, visitKey } from "./lib/use-encounter-replay";
import { useFollowMe } from "./lib/use-follow-me";
import { POLL_MS, useLiveAircraft } from "./lib/use-live-aircraft";
import { useNet } from "./lib/use-net";
import { useNettedLog } from "./lib/use-netted-log";
import { useRoute } from "./lib/use-route";
import { useSession } from "./lib/session";
import type { View } from "./lib/view-route";
import { loadWatchArea, saveWatchArea, type WatchArea } from "./lib/watch-area";
import { AccessDeniedError, AuthenticationRequiredError, ProviderNotConfiguredError } from "./providers/contracts";

// Leaflet (and its CSS) is only needed once the map renders; keep it out of the entry chunk.
/** Selected aircraft's path; pinned comparison paths use the others (kept distinct from the aircraft/trail blues). */
const SELECTED_PATH_COLOR = "#f2b544";
const PINNED_PATH_COLORS = ["#e879f9", "#22d3ee", "#a3e635"] as const;
const MAX_PINNED_PATHS = 3;

const LiveMap = lazy(() => import("./components/LiveMap").then((module) => ({ default: module.LiveMap })));

const NETTED_LAST_OPENED_KEY = "airintel.nettedLog.lastOpenedAt.v1";
const readLastOpened = (): string | null => { try { return window.localStorage.getItem(NETTED_LAST_OPENED_KEY); } catch { return null; } };
const writeLastOpened = (value: string) => { try { window.localStorage.setItem(NETTED_LAST_OPENED_KEY, value); } catch { /* storage is optional */ } };


const NAV: { id: View; label: string; icon: () => ReactNode }[] = [
  { id: "map", label: "Map", icon: MapIcon },
  { id: "aircraft", label: "Aircraft", icon: ListIcon },
  { id: "netted", label: "Netted", icon: NetIcon },
  { id: "history", label: "History", icon: HistoryIcon },
  { id: "review", label: "Saved", icon: () => <span aria-hidden="true">☆</span> },
  { id: "more", label: "More", icon: MoreIcon },
];

export default function App() {
  const session = useSession();
  const { view, icao24: selectedIcao24, logOpen: drawerOpen, navigate, select, openLog: openDrawer, closeLog: closeDrawer } = useRoute();
  const [area, setArea] = useState<WatchArea>(() => loadWatchArea());
  const [mapSettingsOpen, setMapSettingsOpen] = useState(false);
  const [authPrompt, setAuthPrompt] = useState(0);
  const [search, setSearch] = useState<HistorySearch>({ input: "", submitted: "" });
  const [drawerSince, setDrawerSince] = useState<string | null>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement>(null);
  const { latitude, longitude, radiusMi } = area;
  const radiusNm = milesToNm(radiusMi);
  const signedIn = session.status === "signed-in";
  const reviewAccount = signedIn ? session.userId : null;
  const showStars = drawerOpen || view === "aircraft" || view === "netted" || view === "map";
  const reviewMarks = useReviewMarks(reviewAccount, showStars);
  const reviewChange = useReviewChange(reviewAccount ?? "");
  const marked = useMemo(() => new Set(reviewMarks.data?.map(reviewTargetKey)), [reviewMarks.data]);
  const renderStar = (target: ReviewTarget, label: string) => {
    const key = reviewTargetKey(target);
    const saved = marked.has(key);
    return <ReviewStar label={label} saved={saved} pending={starIsBusy(signedIn, reviewMarks, reviewChange.isPending)} onToggle={async () => {
      if (!reviewAccount) { if (drawerOpen) closeDrawer(); setAuthPrompt((value) => value + 1); return; }
      // The marks list failed earlier (e.g. the API was briefly down): reload it so we know whether this is a save or a remove.
      let isSaved = saved;
      if (reviewMarks.isError) {
        const reloaded = await reviewMarks.refetch();
        if (!reloaded.data) return;
        isSaved = reloaded.data.some((mark) => reviewTargetKey(mark) === key);
      }
      reviewChange.mutate({ target, action: isSaved ? "remove" : "save" });
    }} />;
  };
  const aircraftStar = (key: string) => renderStar({ kind: "aircraft", key }, `Star aircraft ${key.toUpperCase()} for review`);
  const encounterStar = (id: string, enteredAt: string) => renderStar({ kind: "encounter", key: id }, `Bookmark encounter from ${new Date(enteredAt).toLocaleString()}`);
  const reviewNotice = reviewChange.isError && reviewChange.variables?.account === reviewAccount
    ? <p className="notice notice-error" role="alert">{reviewChange.error.message}</p>
    : signedIn && reviewMarks.isError && showStars &&
      <p className="notice notice-error" role="alert">{reviewMarks.error.message} <button type="button" className="button button-ghost" onClick={() => void reviewMarks.refetch()}>Retry</button></p>;

  const updateArea = (next: WatchArea) => { setArea(next); saveWatchArea(next); };
  const net = useNet(signedIn, area, updateArea);
  const follow = useFollowMe(area, updateArea);
  // Entries that began since the log was last closed are tagged "New". Runs however it opens or closes, Back included.
  useEffect(() => {
    if (!drawerOpen) return;
    setDrawerSince(readLastOpened());
    return () => writeLastOpened(new Date().toISOString());
  }, [drawerOpen]);
  const go = (next: View, icao24?: string) => { navigate(next, icao24); window.scrollTo({ top: 0 }); };

  const live = useLiveAircraft(area, signedIn);
  const { feed: aircraft, nearby, feedLost, radiusRows, earlierRows, sessionObservations } = live;
  const nettedLog = useNettedLog(area, signedIn);
  const netted = nettedLog.recent;
  const coverage = useQuery({
    queryKey: ["net-coverage", reviewAccount],
    queryFn: ({ signal }) => fetchCoverage(24, signal),
    enabled: signedIn && (drawerOpen || view === "netted" || view === "more"),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const coverageState: CoverageState = !signedIn ? { kind: "signed-out" }
    : coverage.data ? { kind: "ready", data: coverage.data }
      : coverage.error instanceof CoverageNotMigratedError ? { kind: "not-migrated" }
        : coverage.isError ? { kind: "error", message: coverage.error.message } : { kind: "loading" };
  const coverageNote = coverageNotice(signedIn ? coverage.data : undefined);
  // Newly recorded live observations should show up in the Netted log right away.
  const recordedAt = aircraft.data?.recording === "recorded" ? aircraft.dataUpdatedAt : 0;
  useEffect(() => { if (recordedAt && signedIn) void netted.refetch(); }, [recordedAt]);

  const replay = useEncounterReplay(selectedIcao24, nettedLog.known, reviewAccount, signedIn);
  const { track, visit: selectedVisit } = replay;
  const replayEncounter = (icao24: string, enteredAt: string, id?: string) => {
    const visit = nettedLog.known?.aircraft.find((item) => item.icao24 === icao24)?.visits.find((item) => id ? item.id === id : item.enteredAt === enteredAt);
    replay.choose(icao24, visit ? visitKey(visit) : enteredAt, visit ?? null);
    go("history", icao24);
  };

  const nettedState: NettedState = useMemo(() => {
    const sessionList = () => {
      const typeCodes = new Map<string, string>();
      for (const item of sessionObservations) if (item.aircraftTypeCode) typeCodes.set(item.icao24, item.aircraftTypeCode);
      return countRadiusVisits(sessionObservations, { latitude, longitude, radiusNm, gapMinutes: VISIT_GAP_MINUTES })
        .map((summary) => toNettedDto(summary, typeCodes.get(summary.icao24) ?? null));
    };
    if (session.status === "unconfigured") return { kind: "session", reason: "unconfigured", aircraft: sessionList() };
    if (session.status === "checking") return { kind: "loading" };
    if (!signedIn) return { kind: "session", reason: "signed-out", aircraft: sessionList() };
    if (netted.data) return { kind: "ready", source: "recorded", aircraft: netted.data.aircraft, hours: netted.data.query.hours, truncated: netted.data.truncated, net: netted.data.net ?? net.status, lifetime: netted.data.source === "log", totals: netted.data.totals, patternStatus: netted.data.patternStatus ?? null };
    if (netted.error instanceof AccessDeniedError) return { kind: "session", reason: "no-access", aircraft: sessionList() };
    if (netted.error instanceof AuthenticationRequiredError) return { kind: "session", reason: "signed-out", aircraft: sessionList() };
    if (netted.error instanceof ProviderNotConfiguredError) return { kind: "session", reason: "unconfigured", aircraft: sessionList() };
    if (netted.isError) return { kind: "session", reason: "error", aircraft: sessionList() };
    return { kind: "loading" };
  }, [session.status, signedIn, netted.data, netted.error, netted.isError, sessionObservations, latitude, longitude, radiusNm]);

  // The list itself may be a ranking of the whole log; badges and counts keep reading the newest aircraft.
  const { rankedLog } = nettedLog;
  const listState: NettedState = nettedState.kind === "ready" && rankedLog ? { ...nettedState, aircraft: rankedLog.aircraft, truncated: rankedLog.truncated, totals: rankedLog.totals, patternStatus: rankedLog.patternStatus ?? null } : nettedState;
  const logged = (icao24: string | null) => (nettedState.kind === "loading" ? undefined : (nettedState.kind === "ready" && nettedLog.known ? nettedLog.known : nettedState).aircraft.find((item) => item.icao24 === icao24));
  const listProps = { state: listState, sort: nettedLog.sort, onSort: nettedLog.setSort, ranking: nettedLog.ranking, loadFullLog: fetchFullLog };

  // Badge: entries (visits) that began in the last 24 h.
  const entries24h = useMemo(() => {
    if (nettedState.kind === "loading") return 0;
    const cutoff = Date.now() - 24 * 3_600_000;
    return nettedState.aircraft.reduce((sum, item) => sum + item.visits.filter((visit) => Date.parse(visit.enteredAt) >= cutoff).length, 0);
  }, [nettedState]);
  const selectedRow = radiusRows.find((row) => row.icao24 === selectedIcao24)
    ?? (selectedIcao24 ? buildRadiusRows(live.context.filter((point) => point.icao24 === selectedIcao24), [], { latitude, longitude }, aircraft.data?.contextRadiusNm ?? 100)[0] : undefined)
    ?? null;
  const selectedEarlier = selectedRow ? null : earlierRows.find((row) => row.icao24 === selectedIcao24) ?? null;
  const visitCounts = useMemo(() => (nettedState.kind === "ready" ? new Map(nettedState.aircraft.map((item) => [item.icao24, item.visitCount])) : null), [nettedState]);
  const selectedNetted = logged(selectedIcao24) ?? null;
  const selectAircraft = (icao24: string) => { select(icao24); replay.choose(icao24); };

  // Hop between aircraft in the radius list (nearest first) and pin flight paths to compare them on the map.
  const selectedIndex = radiusRows.findIndex((row) => row.icao24 === selectedIcao24);
  const hop = (step: 1 | -1) => {
    if (radiusRows.length === 0) return;
    const next = selectedIndex === -1 ? (step === 1 ? 0 : radiusRows.length - 1) : (selectedIndex + step + radiusRows.length) % radiusRows.length;
    selectAircraft(radiusRows[next]!.icao24);
  };
  const canHop = radiusRows.length > (selectedIndex === -1 ? 0 : 1);
  const [pinnedPaths, setPinnedPaths] = useState<string[]>([]);
  const togglePinned = (icao24: string) => setPinnedPaths((current) => (current.includes(icao24) ? current.filter((item) => item !== icao24) : current.length >= MAX_PINNED_PATHS ? current : [...current, icao24]));
  const pinnedTracks = useQueries({
    queries: pinnedPaths.map((icao24) => ({
      queryKey: ["recent-track", icao24, null, signedIn],
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchRecentTrack(icao24, signal),
      enabled: signedIn,
      refetchInterval: POLL_MS,
      refetchIntervalInBackground: false,
      retry: false,
    })),
  });
  const labelFor = (icao24: string) => {
    const row = radiusRows.find((item) => item.icao24 === icao24) ?? earlierRows.find((item) => item.icao24 === icao24);
    const entry = logged(icao24);
    return row?.callsign ?? entry?.callsign ?? row?.registration ?? entry?.registration ?? icao24.toUpperCase();
  };
  const mapPaths: MapPath[] = [
    ...(selectedIcao24 ? [{ icao24: selectedIcao24, label: labelFor(selectedIcao24), color: SELECTED_PATH_COLOR, points: track.data?.points ?? [], pinned: pinnedPaths.includes(selectedIcao24) }] : []),
    ...pinnedPaths.flatMap((icao24, index) => (icao24 === selectedIcao24 ? [] : [{ icao24, label: labelFor(icao24), color: PINNED_PATH_COLORS[index % PINNED_PATH_COLORS.length]!, points: pinnedTracks[index]?.data?.points ?? [], pinned: true }])),
  ];

  const feedState = aircraft.error instanceof ProviderNotConfiguredError ? { label: "Feed not configured", tone: "warn" } : aircraft.isError ? { label: "Feed unavailable", tone: "error" } : aircraft.isPending ? { label: "Connecting…", tone: "idle" } : { label: "Live", tone: "ok" };
  const liveError = aircraft.error instanceof ProviderNotConfiguredError ? "No live aircraft provider is configured for this deployment. No aircraft are invented." : aircraft.isError ? aircraft.error.message : null;
  const recordedNote = !signedIn ? null : nearby.error instanceof AccessDeniedError ? "Recorded aircraft need the history access grant; showing live aircraft only." : nearby.isError ? "Recorded aircraft are unavailable; showing live aircraft only." : null;
  const recordingNote = aircraft.data?.recording === "recorded" ? "Recording to your Netted log" : aircraft.data?.recording === "no_history_access" ? "Not recording: history access needed" : null;

  return (
    <div className="app-shell" data-view={view}>
      <header className="topbar">
        <div className="brand"><img className="brand-logo" src="/airintel-logo.svg" alt="" aria-hidden="true" /><div className="brand-copy"><strong>AIRIntel</strong><span>Air Route Intelligence</span></div></div>
        <span className={`status-pill is-${feedState.tone}`} role="status" title={feedState.label}><span className="pulse" aria-hidden="true" /><span className="status-label">{feedState.label}</span></span>
        <button ref={drawerTriggerRef} type="button" className="icon-button log-button" onClick={openDrawer} aria-haspopup="dialog" aria-expanded={drawerOpen} aria-label={`Netted log${entries24h > 0 ? `, ${entries24h} ${entries24h === 1 ? "entry" : "entries"} in the last 24 hours` : ""}`}>
          <LogIcon />
          {entries24h > 0 && <span className="log-badge mono" aria-hidden="true">{entries24h > 99 ? "99+" : entries24h}</span>}
        </button>
        <AuthPanel key={authPrompt} defaultOpen={authPrompt > 0} />
      </header>

      <nav className="app-nav" aria-label="Main">
        {NAV.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" className="nav-item" aria-current={view === id ? "page" : undefined} onClick={() => go(id)}>
            <Icon /><span>{label}</span>
            {id === "aircraft" && radiusRows.length > 0 && <span className="nav-badge" aria-label={`${radiusRows.length} aircraft`}>{radiusRows.length}</span>}
          </button>
        ))}
      </nav>

      <main id="main" className="app-main">
        <div className="map-region">
          <div className="map-overlay-top">
            <button type="button" className="watch-chip" onClick={() => go("more")}>
              <PinIcon /><span>{view === "history" && selectedVisit ? "Saved encounter center" : area.source === "device" ? "My location" : area.source === "saved" ? "Saved location" : "Default area"} · {radiusMi} mi</span>
            </button>
            {recordingNote && <span className="status-pill is-ok small">{recordingNote}</span>}
          </div>
          <ErrorBoundary label="The map">
            <Suspense fallback={<div className="map-loading" role="status"><span className="spinner" aria-hidden="true" /> Loading map…</div>}>
              <LiveMap id="live-feed" settingsOpen={mapSettingsOpen} onSettingsOpenChange={setMapSettingsOpen} center={view === "history" && selectedVisit?.centerLatitude != null && selectedVisit.centerLongitude != null ? [selectedVisit.centerLatitude, selectedVisit.centerLongitude] : [latitude, longitude]} observations={live.inside} contextObservations={live.context} countsReady={aircraft.data !== undefined && !feedLost} onOpenList={() => go("aircraft")} selectedIcao24={selectedIcao24} onSelectAircraft={selectAircraft} radiusMi={view === "history" && selectedVisit ? selectedVisit.radiusMi ?? radiusMi : radiusMi} trackPoints={track.data?.points ?? []} replayIndex={replay.index} showReplay={view === "history"} paths={view === "history" ? [] : mapPaths} onUnpinPath={togglePinned} />
            </Suspense>
            {view === "map" && !drawerOpen && reviewNotice && <div className="review-map-notice">{reviewNotice}</div>}
          </ErrorBoundary>
        </div>

        <div className="content-region">
          <ErrorBoundary key={view} label="This view">
          {view === "aircraft" && (
              <AircraftList renderStar={aircraftStar} rows={radiusRows} earlier={earlierRows} visits={visitCounts} selectedIcao24={selectedIcao24} onSelect={selectAircraft} radiusMi={radiusMi} placeLabel={area.source === "device" ? "my location" : area.source === "saved" ? "my saved location" : "the default area"} onSetLocation={area.source === "default" ? () => go("more") : undefined} updatedAt={aircraft.dataUpdatedAt || null} loading={aircraft.isPending} liveError={feedLost || !aircraft.data ? liveError : null} recordedNote={recordedNote} />
          )}
          {view === "netted" && <NettedPanel coverageNote={coverageNote} renderAircraftStar={aircraftStar} renderEncounterStar={encounterStar} onReplay={replayEncounter} {...listProps} radiusMi={radiusMi} selectedIcao24={selectedIcao24} onSelect={selectAircraft} onSignIn={() => setAuthPrompt((value) => value + 1)} onOpenNetSettings={() => go("more")} />}
          {view === "history" && <HistoryView icao24={selectedIcao24} signedIn={signedIn} replay={replay} search={search} onSearch={setSearch} onSelect={selectAircraft} />}
          {view === "review" && <ReviewLater key={reviewAccount ?? "signed-out"} account={reviewAccount} change={reviewChange} onSignIn={() => setAuthPrompt((value) => value + 1)} onOpen={(item) => {
            if (!item.icao24) return;
            replay.choose(item.icao24, item.visit ? visitKey(item.visit) : "", item.visit);
            go("history", item.icao24);
          }} />}
          {view === "more" && (
            <div className="stack-lg">
              <LocationPanel area={area} onChange={updateArea} follow={follow} />
              <NetControl state={net.state} area={area} saving={net.saving} saveError={net.saveError} onToggle={(enabled) => void net.setEnabled(enabled)} onSignIn={() => setAuthPrompt((value) => value + 1)} />
              <HealthBaselinePanel state={net.state} coverage={coverageState} onRetryCoverage={() => void coverage.refetch()} />
              <ControlCircles signedIn={signedIn} onSignIn={() => setAuthPrompt((value) => value + 1)} />
              <section className="panel" aria-labelledby="account-heading">
                <header className="panel-header"><div><p className="eyebrow">Neon Auth</p><h2 id="account-heading">Account</h2></div></header>
                {signedIn ? <AccountSummary /> : <AuthForm />}
              </section>
              <section className="panel" aria-labelledby="map-settings-heading">
                <header className="panel-header"><div><p className="eyebrow">Basemap</p><h2 id="map-settings-heading">Map settings</h2></div></header>
                <p className="muted">Connect a public Mapbox token and choose a style. Stored only on this device.</p>
                <button type="button" className="button button-ghost" onClick={() => setMapSettingsOpen(true)}>Open map settings</button>
              </section>
              <details className="panel evidence-details"><summary>Add supporting evidence</summary><EvidenceUploadPanel /></details>
              <p className="fine-print about">Times are shown in your device's time zone; data is stored in UTC. Distances in statute miles, altitude in feet, speed in mph (converted from ground speed in knots). Live data: adsb.lol (ODbL); when it is unreachable, <a href="https://adsb.fi" target="_blank" rel="noreferrer">adsb.fi</a> or airplanes.live (each aircraft shows its source).</p>
            </div>
          )}
          {view !== "map" && !drawerOpen && reviewNotice}
          </ErrorBoundary>
        </div>
      </main>

      <NettedDrawer open={drawerOpen} onClose={closeDrawer} title="Netted log" subtitle={`Entries into your ${radiusMi} mi radius`}>
        {reviewNotice}
        <NettedPanel coverageNote={coverageNote} renderAircraftStar={aircraftStar} renderEncounterStar={encounterStar} onReplay={replayEncounter} variant="drawer" {...listProps} radiusMi={radiusMi} selectedIcao24={selectedIcao24} newSince={drawerSince} onSelect={selectAircraft} onSignIn={() => { closeDrawer(); setAuthPrompt((value) => value + 1); }} onOpenNetSettings={() => go("more")} />
      </NettedDrawer>

      {selectedIcao24 && view !== "history" && view !== "more" && view !== "review" && (
        <SelectedDock
          icao24={selectedIcao24}
          reviewStar={aircraftStar(selectedIcao24)}
          row={selectedRow ?? selectedEarlier}
          earlier={selectedEarlier !== null}
          netted={selectedNetted}
          onClose={() => select(null)}
          onShowMap={view === "map" ? undefined : () => go("map")}
          onDetails={() => go("history")}
          onPrevious={canHop ? () => hop(-1) : undefined}
          onNext={canHop ? () => hop(1) : undefined}
          position={selectedIndex === -1 ? null : { index: selectedIndex, total: radiusRows.length }}
          outsideRadius={selectedIndex === -1 && selectedRow !== null}
          compared={pinnedPaths.includes(selectedIcao24)}
          onToggleCompare={() => togglePinned(selectedIcao24)}
          compareFull={pinnedPaths.length >= MAX_PINNED_PATHS}
        />
      )}
    </div>
  );
}
