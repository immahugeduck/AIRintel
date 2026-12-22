import { describeCollectionHealth, evaluateBudget } from "../domain/health-baseline";
import { useNow, type NetControlState } from "../lib/use-net";
import { formatLastSeen } from "../domain/units";
import { CoveragePanel, type CoverageState } from "./CoveragePanel";

export function HealthBaselinePanel({ state, coverage, onRetryCoverage }: { state: NetControlState; coverage?: CoverageState; onRetryCoverage?: () => void }) {
  const now = useNow();
  const net = state.kind === "ready" ? state.data.net : null;
  const health = net ? describeCollectionHealth(net.state, net.lastPollStatus, net, now) : "unknown";
  const budget = evaluateBudget(null); // No verified attributable billing API in the app yet.
  const label = health[0]!.toUpperCase() + health.slice(1);
  return (
    <section className="panel" aria-labelledby="collection-health-heading">
      <header className="panel-header"><div><p className="eyebrow">Phase 0 · Advisory only</p><h2 id="collection-health-heading">Collection health &amp; cost</h2></div></header>
      <p role="status"><strong>Collection: {label}</strong></p>
      {state.kind === "signed-out" && <p className="fine-print">Sign in to view your watch-area health.</p>}
      {state.kind === "loading" && <p className="fine-print">Loading collection status…</p>}
      {state.kind === "unavailable" && <p className="notice notice-warn">Collection status unavailable.</p>}
      {net && <><p className="fine-print">Last successful sweep: {net.lastSuccessAt ? formatLastSeen(net.lastSuccessAt) : "Unknown"} · Last result: {net.lastPollStatus ?? "Unknown"}</p><p className="fine-print">Status received: {state.kind === "ready" ? formatLastSeen(state.data.receivedAt) : "Unknown"}</p></>}
      {health !== "healthy" && <p className="fine-print">Missing, incomplete or failed collection does not establish empty airspace.</p>}
      {coverage && coverage.kind !== "signed-out" && <CoveragePanel state={coverage} onRetry={onRetryCoverage} />}
      <p><strong>Monthly cost: {budget === "unknown" ? "Unknown" : budget}</strong></p>
      <p className="fine-print">Verified project billing is not available in this view. Advisory thresholds: $3 warning and $5 target. Cost monitoring never stops collection or deletes records.</p>
    </section>
  );
}
