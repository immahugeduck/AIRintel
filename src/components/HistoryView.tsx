import { useQuery } from "@tanstack/react-query";
import { fetchRouteSummary, fetchTrackInsights, searchAircraft } from "../api/history";
import { fetchAircraftProfile } from "../api/profile";
import { knotsToMph, nmToMiles } from "../domain/units";
import { visitKey, type EncounterReplay } from "../lib/use-encounter-replay";
import { AccessDeniedError, AuthenticationRequiredError, ProviderNotConfiguredError } from "../providers/contracts";
import { AircraftProfilePanel } from "./AircraftProfilePanel";
import { ReplayPanel } from "./ReplayPanel";

/** Kept by the app so a search is still there after a visit to another tab. */
export type HistorySearch = { input: string; submitted: string };

type Props = {
  icao24: string | null;
  signedIn: boolean;
  replay: EncounterReplay;
  search: HistorySearch;
  onSearch: (next: HistorySearch) => void;
  onSelect: (icao24: string) => void;
};

/** Search recorded aircraft, then replay the picked one and read its sourced profile. */
export function HistoryView({ icao24, signedIn, replay, search, onSearch, onSelect }: Props) {
  const { track, visit: selectedVisit } = replay;
  const enabled = icao24 !== null;
  const results = useQuery({ queryKey: ["aircraft-search", search.submitted], queryFn: ({ signal }) => searchAircraft(search.submitted, signal), enabled: search.submitted.length >= 2, retry: false });
  const profile = useQuery({ queryKey: ["aircraft-profile", icao24], queryFn: ({ signal }) => fetchAircraftProfile(icao24!, signal), enabled, retry: false });
  const insights = useQuery({ queryKey: ["track-insights", icao24], queryFn: ({ signal }) => fetchTrackInsights({ icao24: icao24!, hours: 24 }, signal), enabled, retry: false });
  const routeSummary = useQuery({ queryKey: ["route-summary", icao24], queryFn: ({ signal }) => fetchRouteSummary({ icao24: icao24!, hours: 24 }, signal), enabled, retry: false });

  return (
    <div className="stack-lg">
      <section className="panel" aria-labelledby="search-heading">
        <header className="panel-header"><div><p className="eyebrow">Recorded aircraft</p><h2 id="search-heading">Search history</h2></div></header>
        <form className="search-form" role="search" onSubmit={(event) => { event.preventDefault(); onSearch({ ...search, submitted: search.input.trim() }); }}>
          <label htmlFor="history-search" className="sr-only">Registration, ICAO24 or call sign</label>
          <input id="history-search" type="search" inputMode="search" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="search" value={search.input} minLength={2} maxLength={24} pattern="[A-Za-z0-9\-]+" placeholder="N123AB, a1b2c3 or SWA123" onChange={(event) => onSearch({ ...search, input: event.currentTarget.value })} />
          <button type="submit" className="button button-primary">Search</button>
        </form>
        {search.submitted && (
          <div aria-live="polite" className="search-results">
            {results.error instanceof ProviderNotConfiguredError ? <p className="notice notice-warn">Recorded history is not configured. No recorded aircraft are fabricated.</p>
              : results.error instanceof AuthenticationRequiredError ? <p className="notice notice-warn">Sign in to search recorded aircraft.</p>
                : results.error instanceof AccessDeniedError ? <p className="notice notice-warn">Your account needs the history access grant to search.</p>
                  : results.isError ? <p className="notice notice-error" role="alert">{results.error.message}</p>
                    : results.isFetching ? <p className="notice"><span className="spinner" aria-hidden="true" /> Searching recorded observations…</p>
                      : results.data?.aircraft.length === 0 ? <p className="empty-inline">No matching aircraft have been recorded.</p>
                        : <ul className="result-list">{results.data?.aircraft.map((item) => <li key={item.id}><button type="button" className="result-item" aria-pressed={icao24 === item.icao24} onClick={() => onSelect(item.icao24)}><strong className="mono">{item.registration ?? item.icao24.toUpperCase()}</strong><span>{item.icao24.toUpperCase()} · last seen {new Date(item.lastSeenAt).toLocaleString()}</span></button></li>)}</ul>}
          </div>
        )}
      </section>
      {!icao24 ? <p className="empty-inline">Select an aircraft from the map, the Aircraft list, Netted or a search result to see its replay and profile.</p> : (
        <>
          {!signedIn && <p className="notice notice-warn">Sign in to replay saved observations.</p>}
          <label htmlFor="encounter-replay">Recorded encounter</label>
          <select id="encounter-replay" value={selectedVisit ? visitKey(selectedVisit) : ""} onChange={(event) => { replay.choose(icao24, event.target.value, replay.visits.find((entry) => visitKey(entry) === event.target.value) ?? null); }}>
            <option value="">All recorded observations · last 24 hours</option>
            {replay.visits.map((visit) => { const number = replay.numberFor(visit); return <option key={visitKey(visit)} value={visitKey(visit)}>{number == null ? "" : `#${number} · `}{new Date(visit.enteredAt).toLocaleString()} · {visit.observationCount} inside sightings</option>; })}
          </select>
          {selectedVisit && <p className="fine-print">Includes up to 10 minutes of recorded approach and departure on either side, within a 24-hour request. Coverage depends on collection and retention. {selectedVisit.centerLatitude == null ? "Historical center unknown." : "Map uses the saved entry center; follow-me may have moved during this encounter."}</p>}
          {track.isFetching && track.data && <p role="status" className="fine-print">Refreshing recorded observations…</p>}
          {track.isError && track.data && <p role="status" className="notice notice-warn">Refresh failed. Showing the last loaded track.</p>}
          {track.data?.coverage.truncated && <p className="notice notice-warn">Track limited to the newest 10,000 recorded points in this window.</p>}
          {track.isFetching && !track.data ? <p className="notice"><span className="spinner" aria-hidden="true" /> Loading recorded observations…</p>
            : !track.data && track.error instanceof AuthenticationRequiredError ? <p className="notice notice-warn">Sign in to replay recorded tracks.</p>
              : !track.data && track.error instanceof AccessDeniedError ? <p className="notice notice-warn">Replay needs the history access grant.</p>
                : !track.data && track.error instanceof ProviderNotConfiguredError ? <p className="notice notice-warn">Recorded history is not configured.</p>
                  : !track.data && track.isError ? <p className="notice notice-error" role="alert">Track unavailable: {track.error.message}</p>
                    : track.data?.points.length === 0 ? <p className="empty-inline">No retained observations are available in this replay window.</p>
                      : track.data ? <ReplayPanel visit={selectedVisit} key={replay.key} title={selectedVisit ? "Encounter replay + approach/departure" : "24-hour replay"} points={track.data.points} aircraftLabel={track.data.aircraft.registration ?? track.data.aircraft.icao24} index={replay.index} onIndexChange={replay.setIndex} /> : null}
          {insights.data && (
            <section className="replay" aria-labelledby="insights-heading">
              <div className="replay-title"><div><p className="eyebrow">Track insights</p><h3 id="insights-heading">Last 24 hours</h3></div><span>{insights.data.summary.pointCount} points</span></div>
              <dl className="replay-facts">
                <div><dt>Sources</dt><dd>{insights.data.summary.sourceCount}</dd></div>
                <div><dt>Altitude range</dt><dd>{insights.data.summary.altitudeFt.min == null ? "Unknown" : `${Math.round(insights.data.summary.altitudeFt.min).toLocaleString()}–${Math.round(insights.data.summary.altitudeFt.max ?? insights.data.summary.altitudeFt.min).toLocaleString()} ft`}</dd></div>
                <div><dt>Average speed</dt><dd>{insights.data.summary.groundSpeedKt.average == null ? "Unknown" : `${Math.round(knotsToMph(insights.data.summary.groundSpeedKt.average))} mph`}</dd></div>
              </dl>
            </section>
          )}
          {routeSummary.data && (
            <section className="replay" aria-labelledby="route-summary-heading">
              <div className="replay-title"><div><p className="eyebrow">Route analytics</p><h3 id="route-summary-heading">Path summary</h3></div><span>{routeSummary.data.summary.loiteringDetected ? "Loitering" : "Transit"}</span></div>
              <dl className="replay-facts">
                <div><dt>Duration</dt><dd>{Math.round(routeSummary.data.summary.durationMinutes)} min</dd></div>
                <div><dt>Distance</dt><dd>{nmToMiles(routeSummary.data.summary.totalDistanceNm).toFixed(1)} mi</dd></div>
                <div><dt>Loitering</dt><dd>{routeSummary.data.summary.loiteringDetected ? `${Math.round(routeSummary.data.summary.loiteringMinutes)} min` : "None"}</dd></div>
              </dl>
            </section>
          )}
          {profile.isFetching ? <p className="notice"><span className="spinner" aria-hidden="true" /> Building the sourced profile…</p>
            : profile.error instanceof AccessDeniedError ? <p className="notice notice-warn">Aircraft profiles need the profile access grant.</p>
              : profile.error instanceof AuthenticationRequiredError ? <p className="notice notice-warn">Sign in to see aircraft profiles.</p>
                : profile.error instanceof ProviderNotConfiguredError ? <p className="notice notice-warn">Aircraft profiles are not configured. No profile facts are fabricated.</p>
                  : profile.isError ? <p className="notice notice-error" role="alert">Aircraft profile unavailable: {profile.error.message}</p>
                    : profile.data ? <AircraftProfilePanel profile={profile.data} selectedEncounterNumber={selectedVisit ? replay.numberFor(selectedVisit) : null} /> : null}
        </>
      )}
    </div>
  );
}
