import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { fetchRecentTrack, type fetchNettedAircraft } from "../api/history";
import type { TrackPoint } from "../domain/aircraft";
import type { NettedVisit } from "../domain/netted";
import { encounterReplayWindow, replayIndexAt } from "../domain/replay";
import { POLL_MS } from "./use-live-aircraft";

export const visitKey = (visit: NettedVisit) => visit.id ?? visit.enteredAt;

/**
 * The picked aircraft's recorded track, which saved encounter is being replayed, and where the replay is.
 * The encounter and position belong to one aircraft: when another is picked (a tap, or Back), they no longer apply.
 */
export function useEncounterReplay(icao24: string | null, log: Awaited<ReturnType<typeof fetchNettedAircraft>> | undefined, account: string | null, signedIn: boolean) {
  const [chosen, setChosen] = useState<{ icao24: string; entry: string; visit: NettedVisit | null; account: string | null } | null>(null);
  const [position, setPosition] = useState({ key: "", index: 0 });
  const entry = chosen && chosen.icao24 === icao24 ? chosen.entry : "";
  const key = `${icao24}:${entry}`;
  const index = position.key === key ? position.index : 0;
  const setIndex = (next: number) => setPosition({ key, index: next });
  /** `visit` keeps the encounter replayable even if it later drops out of the loaded log. */
  const choose = (aircraft: string, nextEntry = "", visit: NettedVisit | null = null) => {
    setChosen({ icao24: aircraft, entry: nextEntry, visit, account });
    setPosition({ key: "", index: 0 });
  };

  const logged = log?.aircraft.find((item) => item.icao24 === icao24);
  const kept = chosen?.icao24 === icao24 && chosen?.account === account ? chosen?.visit : null;
  const logVisits = logged?.visits ?? [];
  const visits = kept && !logVisits.some((visit) => visitKey(visit) === visitKey(kept)) ? [kept, ...logVisits] : logVisits;
  const visit = visits.find((item) => visitKey(item) === entry);
  // Encounter numbers (oldest = #1) are only shown when the saved log is the source: visits there are newest first and
  // visitCount is the lifetime total, so the newest visit is #visitCount. Window-recomputed lists are not numbered.
  const numberFor = (item: NettedVisit) => {
    if (log?.source !== "log" || !logged) return null;
    const at = logVisits.findIndex((other) => visitKey(other) === visitKey(item));
    return at < 0 ? null : logged.visitCount - at;
  };

  const track = useQuery({
    queryKey: ["recent-track", icao24, visit ? visitKey(visit) : null, signedIn],
    queryFn: ({ signal }) => fetchRecentTrack(icao24!, signal, visit ? encounterReplayWindow(visit) : undefined),
    enabled: icao24 !== null && signedIn,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
  // When a refresh adds points, stay on the same moment rather than the same position in the list.
  const prior = useRef<{ key: string; points: TrackPoint[] } | null>(null);
  useEffect(() => {
    if (!track.data) return;
    const at = prior.current?.key === key ? prior.current.points[index]?.observedAt : undefined;
    if (at) setIndex(replayIndexAt(track.data.points.map((point) => Date.parse(point.observedAt)), Date.parse(at)));
    prior.current = { key, points: track.data.points };
  }, [track.data]);

  return { track, visit, visits, numberFor, index, setIndex, choose, key };
}

export type EncounterReplay = ReturnType<typeof useEncounterReplay>;
