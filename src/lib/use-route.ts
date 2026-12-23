import { useSyncExternalStore } from "react";
import { createRouteStore, type RouteStore } from "./route-store";

let store: RouteStore | undefined;

/** The app's place in the browser history (see route-store.ts for the Back-button rules). */
export function useRoute() {
  store ??= createRouteStore(window);
  const route = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return { ...route, navigate: store.navigate, select: store.select, openLog: store.openLog, closeLog: store.closeLog };
}
