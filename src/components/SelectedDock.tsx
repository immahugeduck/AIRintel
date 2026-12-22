import { useState, type ReactNode } from "react";
import type { NettedAircraft } from "../domain/netted";
import type { RadiusRow } from "../domain/radius-list";
import { formatAltitudeFt, formatDistanceMi, formatLastSeen, formatSpeedMph } from "../domain/units";

type Props = {
  icao24: string;
  reviewStar?: ReactNode;
  row: RadiusRow | null;
  netted: NettedAircraft | null;
  onClose: () => void;
  onShowMap?: (() => void) | undefined;
  onDetails: () => void;
  /** Step to the previous / next aircraft in the radius list; omitted when there is nothing to hop to. */
  onPrevious?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  /** "2 of 14" position in the radius list, when the selected aircraft is in it. */
  position?: { index: number; total: number } | null | undefined;
  /** Keep this aircraft's flight path on the map while hopping to others. */
  compared?: boolean | undefined;
  onToggleCompare?: (() => void) | undefined;
  compareFull?: boolean | undefined;
  /** Selected from the dimmed map context: live, but outside the watch radius (not counted as an entry). */
  outsideRadius?: boolean | undefined;
  /** `row` is the last sighting inside the radius within the past hour, not a current position. */
  earlier?: boolean | undefined;
  /** Start expanded regardless of the remembered preference (tests, deep links). */
  initiallyExpanded?: boolean | undefined;
};

const STORAGE_KEY = "airintel.dock.expanded";
const readExpanded = () => { try { return window.localStorage.getItem(STORAGE_KEY) === "1"; } catch { return false; } };
const writeExpanded = (value: boolean) => { try { window.localStorage.setItem(STORAGE_KEY, value ? "1" : "0"); } catch { /* optional */ } };

/**
 * Selected-aircraft card, docked above the tab bar on phones. Collapsed (default) it is one line: call sign, altitude,
 * speed, distance and the hop buttons. Expanded it adds identity, last-seen time and the actions.
 */
export function SelectedDock({ icao24, row, netted, onClose, onShowMap, onDetails, onPrevious, onNext, position, compared = false, onToggleCompare, compareFull = false, outsideRadius = false, earlier = false, initiallyExpanded, reviewStar }: Props) {
  const [expanded, setExpandedState] = useState(() => initiallyExpanded ?? readExpanded());
  const setExpanded = (value: boolean) => { setExpandedState(value); writeExpanded(value); };
  const callsign = row?.callsign ?? netted?.callsign ?? null;
  const registration = row?.registration ?? netted?.registration ?? netted?.registryRegistration ?? null;
  const aircraftTypeCode = row?.aircraftTypeCode ?? netted?.aircraftTypeCode ?? netted?.registryModel ?? null;
  const name = callsign ?? registration ?? icao24.toUpperCase();
  const summary = row && earlier
    ? ["Not in your radius now", `was ${formatDistanceMi(row.distanceNm)}`]
    : row
    ? [formatAltitudeFt(row.altitudeFt, row.onGround), formatSpeedMph(row.groundSpeedKt), formatDistanceMi(row.distanceNm), ...(outsideRadius ? ["outside radius"] : [])]
    : netted ? [`${netted.visitCount}× entered`, `closest ${netted.closestApproachMi.toFixed(1)} mi`] : ["Not in your radius now"];
  // Never fill registration from a call sign that happens to look like an N-number: unknown stays unknown.
  const identity = `${registration ?? "Registration unknown"} · ${aircraftTypeCode ?? "Type unknown"} · ${icao24.toUpperCase()}`;

  return (
    <aside className={`selected-dock${expanded ? " is-expanded" : ""}`} aria-label="Selected aircraft">
      <div className="dock-bar">
        <button type="button" className="icon-button dock-hop" aria-label="Previous aircraft" onClick={onPrevious} disabled={!onPrevious}>‹</button>
        <button type="button" className="dock-summary" aria-expanded={expanded} aria-controls="dock-details" onClick={() => setExpanded(!expanded)}>
          <span className="dock-name-row">
            <span className="dock-name mono">{name}</span>
            {compared && <i className="dock-compare-dot" title="Path pinned for comparison" />}
            {position && <span className="dock-position">{position.index + 1} of {position.total}</span>}
            <span className="dock-chevron" aria-hidden="true">▾</span>
          </span>
          <span className="dock-line mono">{summary.join(" · ")}</span>
        </button>
        <button type="button" className="icon-button dock-hop" aria-label="Next aircraft" onClick={onNext} disabled={!onNext}>›</button>
        {reviewStar}
        <button type="button" className="icon-button" aria-label="Clear selection" onClick={onClose}>✕</button>
      </div>
      {expanded && (
        <div id="dock-details" className="dock-details">
          <p className="dock-identity mono">{identity}</p>
          <p className="fine-print">
            {row ? `Last seen ${formatLastSeen(row.observedAt)}` : netted ? `Last in your radius ${formatLastSeen(netted.lastSeenAt)}` : null}
            {(row?.registration || row?.aircraftTypeCode) && " · registration and type as broadcast"}
          </p>
          <div className="selected-actions">
            {onToggleCompare && (
              <button type="button" className={`button button-ghost${compared ? " is-active" : ""}`} aria-pressed={compared} onClick={onToggleCompare} disabled={!compared && compareFull}>
                {compared ? "Unpin path" : compareFull ? "3 paths pinned" : "Compare path"}
              </button>
            )}
            {onShowMap && <button type="button" className="button button-ghost" onClick={onShowMap}>Show on map</button>}
            <button type="button" className="button button-primary" onClick={onDetails}>Replay & profile</button>
          </div>
        </div>
      )}
    </aside>
  );
}
