import { useState } from "react";
import type { LogTotals, NettedAircraft } from "../domain/netted";
import { downloadText, nettedEntriesToCsv, nettedFilename, nettedToCsv, nettedToJson } from "../lib/netted-export";

export type LoadFullLog = (onProgress: (loadedEntries: number, totals: LogTotals) => void) => Promise<NettedAircraft[]>;
type Kind = "csv" | "entries" | "json";
type Status = { kind: "idle" } | { kind: "loading"; text: string } | { kind: "saved"; text: string } | { kind: "failed"; text: string };

const count = (value: number) => value.toLocaleString("en-US");

/** Export buttons. With `loadFull`, the file is built from the whole saved log instead of the aircraft on screen. */
export function NettedExport({ aircraft, radiusMi, scope, loadFull }: { aircraft: NettedAircraft[]; radiusMi: number; scope: string; loadFull?: LoadFullLog | undefined }) {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const save = (kind: Kind, list: NettedAircraft[]) => {
    if (kind === "csv") downloadText(nettedFilename("csv"), nettedToCsv(list), "text/csv;charset=utf-8");
    else if (kind === "entries") downloadText(nettedFilename("csv", new Date(), "entries"), nettedEntriesToCsv(list, radiusMi), "text/csv;charset=utf-8");
    else downloadText(nettedFilename("json"), nettedToJson(list, { radiusMi, scope }), "application/json");
  };
  const run = async (kind: Kind) => {
    if (!loadFull) { save(kind, aircraft); return; }
    setStatus({ kind: "loading", text: "Loading your whole log…" });
    try {
      const full = await loadFull((entries, totals) => setStatus({ kind: "loading", text: `Loading your whole log… ${count(entries)} of ${count(totals.entries)} entries` }));
      // Review flags are scored for the aircraft on screen only; the rest export with those columns blank (Unknown).
      const scored = new Map(aircraft.map((item) => [item.icao24, item.pattern ?? null]));
      save(kind, full.map((item) => ({ ...item, pattern: scored.get(item.icao24) ?? null })));
      setStatus({ kind: "saved", text: `Exported ${count(full.length)} aircraft and ${count(full.reduce((sum, item) => sum + item.visits.length, 0))} entries.` });
    } catch (error) {
      setStatus({ kind: "failed", text: `Export failed, no file was saved. ${error instanceof Error ? error.message : ""}`.trim() });
    }
  };
  const busy = status.kind === "loading";
  return (
    <>
      <button type="button" className="button button-ghost" disabled={busy} aria-label="Export netted list as CSV" onClick={() => void run("csv")}>CSV</button>
      <button type="button" className="button button-ghost" disabled={busy} aria-label="Export every entry with closest-point details as CSV" onClick={() => void run("entries")}>Entries CSV</button>
      <button type="button" className="button button-ghost" disabled={busy} aria-label="Export netted list as JSON" onClick={() => void run("json")}>JSON</button>
      {status.kind !== "idle" && <span className="hint netted-export-status" role={status.kind === "failed" ? "alert" : "status"}>{status.text}</span>}
    </>
  );
}
