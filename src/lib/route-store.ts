import { formatRoute, parseRoute, type View, type ViewRoute } from "./view-route";

/** Current place in the app. `logOpen` is the Netted log drawer, which sits on top of a tab as its own Back step. */
export type RouteState = ViewRoute & { logOpen: boolean };

/** The parts of `window` this needs, so the rules can be tested without a browser. */
export type RouteHost = {
  history: Pick<History, "state" | "pushState" | "replaceState" | "back">;
  location: Pick<Location, "pathname" | "search" | "hash">;
  addEventListener: (type: "popstate", listener: () => void) => void;
  removeEventListener: (type: "popstate", listener: () => void) => void;
};

/**
 * Back-button rules:
 * - changing tab adds a step; picking an aircraft inside a tab does not, so Back moves between tabs, not every tap
 * - opening the log adds a step, and closing it any other way than Back removes that step again
 * - leaving the log for another tab turns the log's step into that tab
 * - an aircraft picked in the log stays picked after the log closes
 */
export function createRouteStore(host: RouteHost) {
  const listeners = new Set<() => void>();
  /** history.back() finishes later: until its popstate arrives, the browser is still on the log's step. */
  let closingLog = false;
  /** A tab change made during that moment; its step is added once the browser has caught up. */
  let pushAfterClose = false;

  const read = (): RouteState | null => {
    const route = parseRoute(host.location.hash);
    return route && { ...route, logOpen: (host.history.state as { logOpen?: unknown } | null)?.logOpen === true };
  };
  const url = (route: RouteState) => `${host.location.pathname}${host.location.search}${formatRoute(route)}`;
  const write = (method: "pushState" | "replaceState", route: RouteState) => host.history[method](route.logOpen ? { logOpen: true } : null, "", url(route));

  let current: RouteState = read() ?? { view: "map", icao24: null, logOpen: false };
  // Tidy an unusable address (#/bogus, a mistyped code) without adding a step; a bare address is left alone.
  if (host.location.hash.startsWith("#/") && host.location.hash !== formatRoute(current)) write("replaceState", current);

  const set = (next: RouteState) => { current = next; for (const listener of listeners) listener(); };

  const onPopState = () => {
    if (closingLog) {
      closingLog = false;
      write(pushAfterClose ? "pushState" : "replaceState", current);
      pushAfterClose = false;
      return;
    }
    const next = read();
    if (!next) { write("replaceState", current); return; } // someone else's #anchor: stay where we are
    if (current.logOpen && !next.logOpen && next.view === current.view && next.icao24 !== current.icao24) {
      next.icao24 = current.icao24;
      write("replaceState", next);
    }
    set(next);
  };

  const closeLog = () => {
    if (!current.logOpen) return;
    closingLog = true;
    set({ ...current, logOpen: false });
    host.history.back();
  };

  return {
    subscribe(listener: () => void) {
      if (listeners.size === 0) host.addEventListener("popstate", onPopState);
      listeners.add(listener);
      return () => { listeners.delete(listener); if (listeners.size === 0) host.removeEventListener("popstate", onPopState); };
    },
    getSnapshot: () => current,
    /** Opens a tab, optionally with an aircraft picked (default: keep the current one). */
    navigate(view: View, icao24: string | null = current.icao24) {
      const next: RouteState = { view, icao24, logOpen: false };
      if (closingLog) { pushAfterClose ||= view !== current.view; set(next); return; }
      if (current.logOpen && view === current.view) { current = { ...current, icao24 }; closeLog(); return; }
      write(current.logOpen || view === current.view ? "replaceState" : "pushState", next);
      set(next);
    },
    /** Picks (or clears) an aircraft without leaving the tab. */
    select(icao24: string | null) {
      if (icao24 === current.icao24) return;
      const next = { ...current, icao24 };
      if (!closingLog) write("replaceState", next);
      set(next);
    },
    openLog() {
      if (current.logOpen || closingLog) return;
      const next = { ...current, logOpen: true };
      write("pushState", next);
      set(next);
    },
    closeLog,
  };
}

export type RouteStore = ReturnType<typeof createRouteStore>;
