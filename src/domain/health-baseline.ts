import type { NetState } from "./net";
export type BudgetLevel = "unknown" | "normal" | "warning" | "over-target";
/** Advisory only; never used to control the collector. */
export function evaluateBudget(projectedUsd: number | null): BudgetLevel {
  if (projectedUsd === null || !Number.isFinite(projectedUsd) || projectedUsd < 0) return "unknown";
  return projectedUsd >= 5 ? "over-target" : projectedUsd >= 3 ? "warning" : "normal";
}
export function describeCollectionHealth(state: NetState, lastStatus: string | null, freshness: {lastSuccessAt: string | null; staleAfterMinutes: number}, now = new Date()) {
  if (state !== "active") return state;
  const last = freshness.lastSuccessAt ? Date.parse(freshness.lastSuccessAt) : NaN;
  const age = now.getTime() - last;
  if (!Number.isFinite(age) || age < 0 || !Number.isFinite(freshness.staleAfterMinutes) || freshness.staleAfterMinutes <= 0) return "unknown";
  if (age > freshness.staleAfterMinutes * 60_000) return "stale";
  if (lastStatus === null) return "unknown";
  return lastStatus === "ok" ? "healthy" : "degraded";
}
