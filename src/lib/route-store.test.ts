import { describe, expect, it } from "vitest";
import { createRouteStore } from "./route-store";
import { VIEWS, formatRoute, parseRoute } from "./view-route";

/** Minimal browser history: like the real one, back()/forward() take effect later and then fire popstate. */
function fakeBrowser(startHash = "", state: unknown = null) {
  const entries = [{ state, url: `/?app=1${startHash}` }];
  let at = 0;
  const listeners = new Set<() => void>();
  const pending: (() => void)[] = [];
  const travel = (step: number) => pending.push(() => { if (entries[at + step]) { at += step; for (const listener of [...listeners]) listener(); } });
  const host = {
    history: {
      get state() { return entries[at]!.state; },
      pushState: (next: unknown, _title: string, url?: string | URL | null) => { entries.splice(at + 1, entries.length, { state: next, url: String(url) }); at += 1; },
      replaceState: (next: unknown, _title: string, url?: string | URL | null) => { entries[at] = { state: next, url: String(url) }; },
      back: () => { travel(-1); },
    },
    location: { pathname: "/", search: "?app=1", get hash() { const url = entries[at]!.url; return url.includes("#") ? url.slice(url.indexOf("#")) : ""; } },
    addEventListener: (_type: "popstate", listener: () => void) => { listeners.add(listener); },
    removeEventListener: (_type: "popstate", listener: () => void) => { listeners.delete(listener); },
  };
  const settle = () => { while (pending.length) pending.shift()!(); };
  const store = createRouteStore(host);
  store.subscribe(() => undefined);
  return {
    store, settle,
    back: () => { travel(-1); settle(); },
    forward: () => { travel(1); settle(); },
    anchor: (hash: string) => { entries.splice(at + 1, entries.length, { state: null, url: `/?app=1${hash}` }); at += 1; for (const listener of [...listeners]) listener(); },
    here: () => ({ ...store.getSnapshot(), hash: host.location.hash, step: at, steps: entries.length }),
    urls: () => entries.map((entry) => entry.url),
  };
}

describe("addresses", () => {
  it("round-trips every tab, with and without an aircraft", () => {
    for (const view of VIEWS) for (const icao24 of [null, "a1b2c3"]) expect(parseRoute(formatRoute({ view, icao24 }))).toEqual({ view, icao24 });
  });
  it("falls back safely on anything unexpected", () => {
    expect(parseRoute("")).toEqual({ view: "map", icao24: null });
    expect(parseRoute("#/bogus/a1b2c3")).toEqual({ view: "map", icao24: null });
    expect(parseRoute("#/history/A1B2C3")).toEqual({ view: "history", icao24: "a1b2c3" });
    for (const bad of ["zzz", "a1b2c", "a1b2c3d", "<script>", "%00"]) expect(parseRoute(`#/history/${bad}`)).toEqual({ view: "history", icao24: null });
    expect(parseRoute("#main")).toBeNull();
  });
});

describe("Back button", () => {
  it("moves between tabs, not between aircraft taps", () => {
    const app = fakeBrowser();
    app.store.navigate("aircraft");
    for (const icao24 of ["aaa111", "bbb222", "ccc333"]) app.store.select(icao24);
    app.store.navigate("history");
    expect(app.here()).toMatchObject({ hash: "#/history/ccc333", steps: 3 });
    app.back();
    expect(app.here()).toMatchObject({ view: "aircraft", icao24: "ccc333" });
    app.back();
    expect(app.here()).toMatchObject({ view: "map", step: 0 });
    app.forward();
    expect(app.here()).toMatchObject({ view: "aircraft", icao24: "ccc333" });
  });
  it("adds no step for tapping the tab you are on", () => {
    const app = fakeBrowser();
    app.store.navigate("netted"); app.store.navigate("netted");
    expect(app.here().steps).toBe(2);
  });
  it("closes the log first, keeping an aircraft picked in it", () => {
    const app = fakeBrowser("#/aircraft/aaa111");
    app.store.openLog();
    app.store.select("bbb222");
    app.back();
    expect(app.here()).toMatchObject({ view: "aircraft", logOpen: false, icao24: "bbb222", hash: "#/aircraft/bbb222", step: 0 });
  });
  it("leaves no dead step when the log is closed with its button", () => {
    const app = fakeBrowser();
    app.store.navigate("netted");
    app.store.openLog();
    app.store.select("bbb222");
    app.store.closeLog();
    expect(app.here().logOpen).toBe(false); // closes at once, before the browser catches up
    app.settle();
    expect(app.here()).toMatchObject({ view: "netted", icao24: "bbb222", hash: "#/netted/bbb222", step: 1 });
    app.back();
    expect(app.here()).toMatchObject({ view: "map", step: 0 });
  });
  it("turns the log's step into the tab it leads to", () => {
    const app = fakeBrowser();
    app.store.openLog();
    app.store.navigate("history", "bbb222");
    app.settle();
    expect(app.here()).toMatchObject({ view: "history", icao24: "bbb222", logOpen: false, steps: 2 });
    app.back();
    expect(app.here()).toMatchObject({ view: "map", logOpen: false });
  });
  it("does not duplicate the tab when the log leads back to the same one", () => {
    const app = fakeBrowser("#/history/aaa111");
    app.store.openLog();
    app.store.navigate("history", "bbb222");
    app.settle();
    expect(app.here()).toMatchObject({ view: "history", icao24: "bbb222", logOpen: false, step: 0 });
  });
  it("survives a tab tap in the instant after the log closes", () => {
    const app = fakeBrowser();
    app.store.openLog();
    app.store.closeLog();
    app.store.navigate("more");
    expect(app.here().view).toBe("more");
    app.settle();
    expect(app.here()).toMatchObject({ view: "more", hash: "#/more", step: 1 });
    app.back();
    expect(app.here().view).toBe("map");
  });
  it("reopens the log on Forward and after a reload", () => {
    const app = fakeBrowser();
    app.store.openLog(); app.back(); app.forward();
    expect(app.here().logOpen).toBe(true);
    expect(fakeBrowser("#/map", { logOpen: true }).here().logOpen).toBe(true);
  });
  it("stays put for the Skip to content link", () => {
    const app = fakeBrowser("#/aircraft/aaa111");
    app.anchor("#main");
    expect(app.here()).toMatchObject({ view: "aircraft", icao24: "aaa111", hash: "#/aircraft/aaa111" });
  });
  it("tidies an unusable address without adding a step", () => {
    expect(fakeBrowser("#/bogus").here()).toMatchObject({ view: "map", hash: "#/map", steps: 1 });
    expect(fakeBrowser().here()).toMatchObject({ view: "map", hash: "", steps: 1 });
  });
  it("puts nothing but the tab and aircraft code in the address", () => {
    const app = fakeBrowser();
    app.store.navigate("more"); app.store.navigate("history", "a1b2c3"); app.store.openLog();
    expect(app.urls()).toEqual(["/?app=1", "/?app=1#/more", "/?app=1#/history/a1b2c3", "/?app=1#/history/a1b2c3"]);
  });
});
