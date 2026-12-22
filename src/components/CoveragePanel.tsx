import { coveredPercent, formatDuration, longestGap, periodMinutes, type CoveragePeriod, type CoverageResponse } from "../domain/net-coverage";

export type CoverageState =
  | { kind: "signed-out" }
  | { kind: "loading" }
  | { kind: "not-migrated" }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: CoverageResponse };

type Props = { state: CoverageState; onRetry?: (() => void) | undefined; timeZone?: string | undefined };

/** "7:08 PM to 7:30 PM", with the weekday when it did not start on the same day the window ends. */
export function formatGapTimes(gap: CoveragePeriod, windowEnd: string, timeZone?: string): string {
  const zone = timeZone ? { timeZone } : {};
  const day = (value: string) => new Date(value).toLocaleDateString("en-US", { weekday: "short", ...zone });
  const time = (value: string) => new Date(value).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...zone });
  return `${day(gap.startedAt) === day(windowEnd) ? "" : `${day(gap.startedAt)} `}${time(gap.startedAt)} to ${time(gap.endedAt)}`;
}

/** When the always-on net was listening, so an empty stretch of sky can be told apart from a silent recorder. */
export function CoveragePanel({ state, onRetry, timeZone }: Props) {
  return (
    <div className="coverage">
      <h3>When the net was listening</h3>
      {state.kind === "signed-out" && <p className="fine-print">Sign in to see when your net was listening.</p>}
      {state.kind === "loading" && <p className="fine-print" role="status"><span className="spinner" aria-hidden="true" /> Loading the listening log…</p>}
      {state.kind === "not-migrated" && <p className="notice notice-warn">The listening log is not set up on the server yet. Apply database migration 0011, then reload.</p>}
      {state.kind === "error" && <div className="notice notice-error" role="alert"><p>{state.message}</p>{onRetry && <button type="button" className="button button-ghost" onClick={onRetry}>Try again</button>}</div>}
      {state.kind === "ready" && (state.data.knownSince === null
        ? <p className="fine-print">No checks logged yet. The log fills in after the next sweep while “Keep netting when app is closed” is on. Earlier time stays Unknown.</p>
        : <Coverage data={state.data} timeZone={timeZone} />)}
    </div>
  );
}

function Coverage({ data, timeZone }: { data: CoverageResponse; timeZone?: string | undefined }) {
  const start = Date.parse(data.windowStart);
  const span = Date.parse(data.windowEnd) - start;
  const place = (from: string, to: string) => {
    const left = (Date.parse(from) - start) / span * 100;
    return { left: `${left.toFixed(3)}%`, width: `${((Date.parse(to) - start) / span * 100 - left).toFixed(3)}%` };
  };
  const percent = coveredPercent(data);
  const longest = longestGap(data);
  const unknown = data.windowMinutes - data.knownMinutes;
  const knownFrom = new Date(Math.max(start, Date.parse(data.knownSince!))).toISOString();
  const windowLabel = formatDuration(data.windowMinutes);
  const gapText = longest
    ? `${data.gaps.length} ${data.gaps.length === 1 ? "gap" : "gaps"}. Longest: ${formatDuration(periodMinutes(longest))}, ${formatGapTimes(longest, data.windowEnd, timeZone)}.`
    : "No gaps.";
  const clock = new Date(start).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });
  return (
    <>
      <p><strong className="mono coverage-percent">{percent === null ? "Unknown" : `${percent}%`}</strong>{percent !== null && ` of the last ${formatDuration(unknown >= 1 ? data.knownMinutes : data.windowMinutes)}`}</p>
      <div className="coverage-bar" role="img" aria-label={`Last ${windowLabel}: listening ${percent ?? 0}% of the logged time. ${gapText}`}>
        {unknown > 0 && <i className="coverage-unknown" style={place(data.windowStart, knownFrom)} />}
        {data.periods.map((period) => <i key={period.startedAt} className="coverage-on" style={place(period.startedAt, period.endedAt)} />)}
        {data.gaps.map((gap) => <i key={gap.startedAt} className="coverage-off" style={place(gap.startedAt, gap.endedAt)} />)}
      </div>
      <p className="coverage-ends fine-print"><span>{windowLabel} ago, {clock}</span><span>Now</span></p>
      <p className="coverage-key fine-print" aria-hidden="true"><span><i className="coverage-on" />Listening</span><span><i className="coverage-off" />Not listening</span>{unknown > 0 && <span><i className="coverage-unknown" />Unknown</span>}</p>
      <p>{gapText}</p>
      <p className="fine-print">Counts the background sweep only. Aircraft recorded while the app is open are saved even during a gap.{unknown >= 1 ? " Logging began partway through this period, so earlier time is Unknown." : ""}</p>
    </>
  );
}
