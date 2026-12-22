import { useMemo, useState, type ReactNode } from "react";
import { compassPoint } from "../domain/geometry";
import { relativeMotion, sortRadiusRows, verticalTrend, type RadiusRow, type RadiusSort } from "../domain/radius-list";
import { EM_DASH, formatAltitudeFt, formatDistanceMi, formatSpeedMph } from "../domain/units";

type Props = {
  /** Aircraft the live feed places inside the radius now. Its length is the count shown everywhere. */
  rows: RadiusRow[];
  /** Seen inside within the past hour, but not there now. Never counted. */
  earlier: RadiusRow[];
  /** Entries logged per aircraft (icao24), or null when the log is not available (signed out, loading). */
  visits: ReadonlyMap<string, number> | null;
  radiusMi: number;
  /** "my location", "my saved location" or "the default area". */
  placeLabel: string;
  /** Offered while the app is still watching the default area. */
  onSetLocation?: (() => void) | undefined;
  /** When the live feed last answered (ms), or null. */
  updatedAt: number | null;
  renderStar?: (icao24: string) => ReactNode;
  selectedIcao24: string | null;
  onSelect: (icao24: string) => void;
  loading: boolean;
  liveError: string | null;
  recordedNote: string | null;
  /** Optional time zone override (tests/harness); defaults to the browser's zone. */
  timeZone?: string;
};

export const formatRadius = (radiusMi: number) => `${Number.isInteger(radiusMi) ? radiusMi : radiusMi.toFixed(1)} mi`;

const MOTION_LABEL = { closer: "getting closer", away: "moving away", passing: "passing by" } as const;
const TREND_LABEL = { climbing: "Climbing", descending: "Descending", level: "Level" } as const;
const TREND_MARK = { climbing: "▲", descending: "▼", level: "" } as const;
const nameOf = (row: RadiusRow) => row.callsign ?? row.registration ?? row.icao24.toUpperCase();

function describe(row: RadiusRow) {
  const trend = row.onGround ? null : verticalTrend(row.verticalRateFpm);
  const motion = relativeMotion(row);
  return {
    identity: [row.aircraftTypeCode ?? "Type unknown", row.registration && row.registration !== nameOf(row) ? row.registration : null].filter(Boolean).join(", "),
    where: `${formatDistanceMi(row.distanceNm)} ${compassPoint(row.bearingDeg)}`,
    motion: motion ? MOTION_LABEL[motion] : "direction unknown",
    trend,
    climb: row.onGround ? "On the ground" : trend === null ? "Climb rate unknown" : trend === "level" ? TREND_LABEL.level : `${TREND_LABEL[trend]} ${Math.abs(Math.round(row.verticalRateFpm!)).toLocaleString("en-US")} ft/min`,
    heading: row.trackDeg === null ? "Heading unknown" : `Heading ${compassPoint(row.trackDeg)}`,
  };
}

/** The watch circle in miniature, north up: the dot is you, the arrow is the aircraft at its true bearing and distance. */
function StripScope({ row, radiusNm }: { row: RadiusRow; radiusNm: number }) {
  const reach = 21 * Math.min(1, row.distanceNm / radiusNm);
  const angle = row.bearingDeg * Math.PI / 180;
  const x = 26 + reach * Math.sin(angle);
  const y = 26 - reach * Math.cos(angle);
  return (
    <svg className="strip-scope" viewBox="0 0 52 52" aria-hidden="true">
      <circle cx="26" cy="26" r="24.5" className="scope-rim" />
      <circle cx="26" cy="26" r="12" className="scope-ring" />
      <path d="M26 1.5v4" className="scope-north" />
      <circle cx="26" cy="26" r="2" className="scope-me" />
      <g transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${row.trackDeg ?? 0})`}>
        {row.trackDeg === null ? <circle r="3.6" className="scope-plane" /> : <path d="M0-6.5 4.6 5.5 0 3-4.6 5.5Z" className="scope-plane" />}
      </g>
    </svg>
  );
}

const SORTS: { id: RadiusSort; label: string }[] = [
  { id: "nearest", label: "Nearest" }, { id: "lowest", label: "Lowest" }, { id: "fastest", label: "Fastest" }, { id: "netted", label: "Most netted" },
];

/**
 * The Aircraft page: one strip per aircraft, laid out like a controller's flight progress strip, so it answers
 * "what is it and what is it doing" while the Map answers "where is everything".
 */
export function AircraftList({ rows, earlier, visits, radiusMi, placeLabel, onSetLocation, updatedAt, selectedIcao24, onSelect, loading, liveError, recordedNote, timeZone, renderStar }: Props) {
  const [chosenSort, setSort] = useState<RadiusSort>("nearest");
  const sort = chosenSort === "netted" && !visits ? "nearest" : chosenSort;
  const sorted = useMemo(() => sortRadiusRows(rows, sort, visits), [rows, sort, visits]);
  const radiusNm = radiusMi * 1609.344 / 1852;
  const clock = (value: number | string, seconds = false) => new Date(value).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), ...(timeZone ? { timeZone } : {}) });
  const nettedLabel = (row: RadiusRow) => {
    const count = visits?.get(row.icao24);
    return count === undefined ? null : count === 1 ? "Netted once" : `Netted ${count} times`;
  };

  return (
    <div className="strip-board">
      <section className="strip-now" aria-labelledby="radius-heading">
        <header className="strip-header">
          <div>
            <h2 id="radius-heading"><span className="strip-count mono">{liveError ? EM_DASH : rows.length}</span> in radius now</h2>
            <p className="muted">Within {formatRadius(radiusMi)} of {placeLabel}{updatedAt !== null && !liveError ? `. Updated ${clock(updatedAt, true)}` : ""}</p>
          </div>
          {onSetLocation && <button type="button" className="button button-ghost" onClick={onSetLocation}>Set my location</button>}
        </header>
        {liveError && <p className="notice notice-error" role="alert">Live feed: {liveError}</p>}
        {recordedNote && <p className="notice">{recordedNote}</p>}
        {rows.length > 1 && (
          <div className="strip-sort" role="group" aria-label="Sort aircraft">
            {SORTS.filter(({ id }) => id !== "netted" || visits).map(({ id, label }) => <button key={id} type="button" className="chip-toggle" aria-pressed={sort === id} onClick={() => setSort(id)}>{label}</button>)}
          </div>
        )}
        {rows.length === 0 ? (!liveError && (
          <div className="empty-state" role="status">
            {loading ? <><span className="spinner" aria-hidden="true" /><p>Looking for aircraft…</p></> : <><p><strong>Nothing inside {formatRadius(radiusMi)} right now.</strong></p><p>New arrivals show up here on their own.</p></>}
          </div>
        )) : (
          <ul className="strips" role="list">
            {sorted.map((row) => {
              const selected = row.icao24 === selectedIcao24;
              const text = describe(row);
              const netted = nettedLabel(row);
              return (
                <li key={row.icao24} className={`strip${selected ? " is-selected" : ""}`}>
                  <button type="button" className="strip-main" aria-pressed={selected} onClick={() => onSelect(row.icao24)}
                    aria-label={`${nameOf(row)}, ${text.identity}, ${text.where}, ${text.motion}, altitude ${formatAltitudeFt(row.altitudeFt, row.onGround)}, ${text.climb}, speed ${formatSpeedMph(row.groundSpeedKt)}, ${text.heading}${netted ? `, ${netted}` : ""}`}>
                    <StripScope row={row} radiusNm={radiusNm} />
                    <span className="strip-ident"><strong className="mono">{nameOf(row)}</strong><small>{text.identity}</small>{netted && <small className="strip-netted">{netted}</small>}</span>
                    <span className="strip-cell strip-where"><b className="mono">{text.where}</b><small>{text.motion}</small></span>
                    <span className="strip-cell strip-altitude"><b className="mono">{formatAltitudeFt(row.altitudeFt, row.onGround)}{text.trend && TREND_MARK[text.trend] && <i className={`trend is-${text.trend}`}>{TREND_MARK[text.trend]}</i>}</b><small>{text.climb}</small></span>
                    <span className="strip-cell strip-speed"><b className="mono">{formatSpeedMph(row.groundSpeedKt)}</b><small>{text.heading}</small></span>
                  </button>
                  {renderStar?.(row.icao24)}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {earlier.length > 0 && (
        <section className="strip-earlier" aria-labelledby="earlier-heading">
          <header>
            <h3 id="earlier-heading">Seen in the last hour</h3>
            <p className="muted">{liveError ? "The live feed is down, so some of these may still be inside." : `${earlier.length} not inside now, so not in the count.`}</p>
          </header>
          <ul role="list">
            {earlier.map((row) => (
              <li key={row.icao24}>
                <button type="button" className="earlier-row" aria-pressed={row.icao24 === selectedIcao24} onClick={() => onSelect(row.icao24)}>
                  <strong className="mono">{nameOf(row)}</strong>
                  <span>{formatAltitudeFt(row.altitudeFt, row.onGround)}</span>
                  <time dateTime={row.observedAt}>{clock(row.observedAt)}</time>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
