import { z } from "zod";

/**
 * Where the user is in the app, kept in the URL hash (#/aircraft, #/history/a1b2c3) so the phone's Back button moves
 * through tabs and a page can be bookmarked. Only the tab and an aircraft's public ICAO code ever go in the URL:
 * never a location, radius, email or account id.
 */
export const VIEWS = ["map", "aircraft", "netted", "history", "review", "more"] as const;
export type View = (typeof VIEWS)[number];

const viewSchema = z.enum(VIEWS);
const icaoSchema = z.string().toLowerCase().regex(/^[0-9a-f]{6}$/);

export type ViewRoute = { view: View; icao24: string | null };

/** Null when the hash is not one of ours (e.g. the "Skip to content" link's #main). Unknown tabs fall back to the map. */
export function parseRoute(hash: string): ViewRoute | null {
  if (hash === "" || hash === "#") return { view: "map", icao24: null };
  if (!hash.startsWith("#/")) return null;
  const [rawView, rawIcao] = hash.slice(2).split("/");
  const view = viewSchema.safeParse(rawView);
  if (!view.success) return { view: "map", icao24: null };
  const icao24 = icaoSchema.safeParse(rawIcao);
  return { view: view.data, icao24: icao24.success ? icao24.data : null };
}

export const formatRoute = ({ view, icao24 }: ViewRoute): string => `#/${view}${icao24 ? `/${icao24}` : ""}`;
