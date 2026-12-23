import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { fetchNettedAircraft } from "../api/history";
import { NETTED_DEFAULT_HOURS, type NettedResponse, type NettedSort } from "../domain/netted";
import { POLL_MS } from "./use-live-aircraft";

/**
 * The account's saved log. The newest aircraft are always loaded (badges, counts and "New" tags read them). Any other
 * order is ranked by the server over the whole log, because sorting only the newest 500 here would leave out an
 * aircraft that visits most but was not seen lately.
 */
export function useNettedLog(area: { latitude: number; longitude: number; radiusMi: number }, signedIn: boolean) {
  const { latitude, longitude, radiusMi } = area;
  const [sort, setSort] = useState<NettedSort>("recent");
  const options = { refetchInterval: POLL_MS * 3, refetchIntervalInBackground: false, retry: false } as const;
  const load = (order: NettedSort) => ({ signal }: { signal: AbortSignal }) => fetchNettedAircraft({ latitude, longitude, radiusMi, hours: NETTED_DEFAULT_HOURS, scope: "log", sort: order }, signal);
  const recent = useQuery({ queryKey: ["netted-aircraft", latitude, longitude, radiusMi], queryFn: load("recent"), enabled: signedIn, ...options });
  const needsRanking = signedIn && sort !== "recent" && recent.data?.source === "log" && recent.data.truncated;
  const ranked = useQuery({ queryKey: ["netted-aircraft-ranked", sort, latitude, longitude, radiusMi], queryFn: load(sort), enabled: needsRanking, ...options });
  const rankedLog = needsRanking ? ranked.data : undefined;
  const ranking: "whole" | "loading" | "failed" = !needsRanking || rankedLog ? "whole" : ranked.isError ? "failed" : "loading";
  /** Every loaded aircraft: the newest ones plus those only the ranking brought in. */
  const known = useMemo((): NettedResponse | undefined => {
    if (!recent.data || !rankedLog) return recent.data;
    const newest = new Set(recent.data.aircraft.map((item) => item.icao24));
    return { ...recent.data, aircraft: [...recent.data.aircraft, ...rankedLog.aircraft.filter((item) => !newest.has(item.icao24))] };
  }, [recent.data, rankedLog]);
  return { recent, rankedLog, known, ranking, sort, setSort };
}
