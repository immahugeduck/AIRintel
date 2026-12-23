import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { fetchAircraft } from "../api/aircraft";
import { fetchNearbyAircraft } from "../api/history";
import type { AircraftObservation } from "../domain/aircraft";
import { isFeedLost } from "../domain/live-feed";
import { splitRadiusRows } from "../domain/radius-list";
import { milesToNm } from "../domain/units";
import { ProviderNotConfiguredError } from "../providers/contracts";
import type { WatchArea } from "./watch-area";

const envNumber = (value: string | undefined, fallback: number) => {
  const parsed = value?.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
};
export const POLL_MS = Math.max(10, envNumber(import.meta.env.VITE_POLL_INTERVAL_SECONDS, 20)) * 1000;
const SESSION_WINDOW_MS = 6 * 3_600_000;
const NO_LIVE: AircraftObservation[] = [];

/** Live aircraft for the watch area, what was recorded there recently, and what this visit has seen. */
export function useLiveAircraft(area: WatchArea, signedIn: boolean) {
  const { latitude, longitude, radiusMi } = area;
  const radiusNm = milesToNm(radiusMi);
  const centerMode = area.followMe ? "follow" as const : area.source === "default" ? undefined : "fixed" as const;
  const query = useMemo(() => ({ latitude, longitude, radiusNm }), [latitude, longitude, radiusNm]);
  const feed = useQuery({
    queryKey: ["aircraft", query, signedIn, centerMode],
    queryFn: ({ signal }) => fetchAircraft(query, signal, centerMode),
    refetchInterval: POLL_MS,
    // Polling pauses while the tab is hidden/unfocused and resumes (with an immediate refetch) when it returns.
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: (count, error) => !(error instanceof ProviderNotConfiguredError) && count < 2,
  });
  const nearby = useQuery({
    queryKey: ["nearby-aircraft", latitude, longitude, radiusNm],
    queryFn: ({ signal }) => fetchNearbyAircraft({ latitude, longitude, radiusNm, hours: 1 }, signal),
    enabled: signedIn,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });

  // Real live observations seen during this visit (bounded), used for the session-only netted fallback.
  const areaKey = `${latitude}:${longitude}:${radiusMi}`;
  const [session, setSession] = useState<{ area: string; observations: AircraftObservation[] }>({ area: areaKey, observations: [] });
  useEffect(() => {
    setSession((previous) => {
      const cutoff = Date.now() - SESSION_WINDOW_MS;
      const seen = new Map<string, AircraftObservation>();
      for (const item of [...(previous.area === areaKey ? previous.observations : []), ...(feed.data?.observations ?? [])]) {
        if (Date.parse(item.observedAt) >= cutoff) seen.set(`${item.icao24}:${item.observedAt}`, item);
      }
      return { area: areaKey, observations: [...seen.values()].slice(-20_000) };
    });
  }, [feed.data, areaKey]);

  // One source for every count: `radiusRows` is what the live feed reports inside the radius, signed in or not. Recorded
  // sightings (the account's recorder plus this visit) only feed the separate "Seen in the last hour" list.
  const feedLost = isFeedLost(feed.isError, feed.dataUpdatedAt, Date.now());
  const inside = feedLost ? NO_LIVE : feed.data?.observations ?? NO_LIVE;
  const context = feedLost ? NO_LIVE : feed.data?.contextObservations ?? NO_LIVE;
  const { now: radiusRows, earlier: earlierRows } = useMemo(
    () => splitRadiusRows(inside, [...(nearby.data?.matches ?? []), ...(session.area === areaKey ? session.observations : [])], { latitude, longitude }, radiusNm, Date.now()),
    [inside, nearby.data, session, areaKey, latitude, longitude, radiusNm],
  );
  return { feed, nearby, feedLost, inside, context, radiusRows, earlierRows, sessionObservations: session.observations };
}
