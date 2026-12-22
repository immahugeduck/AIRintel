import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AircraftList } from "./AircraftList";
import { SelectedDock } from "./SelectedDock";
import { splitRadiusRows } from "../domain/radius-list";

// Synthetic UI vectors only, not real aircraft.
const observedAt = "2026-11-08T12:00:00Z";
const center = { latitude: 40, longitude: -86 };
const { now, earlier } = splitRadiusRows(
  [{ icao24: "aaa111", callsign: "TEST1", registration: "N99ZZ", aircraftTypeCode: "TST1", latitude: 40.05, longitude: -86, altitudeFt: 2000, groundSpeedKt: 120, trackDeg: 180, verticalRateFpm: -640, observedAt }],
  [{ icao24: "bbb222", latitude: 40.02, longitude: -86, observedAt: "2026-11-08T11:20:00Z" }],
  center, 6, Date.parse(observedAt),
);
const base = { rows: now, earlier, visits: null, radiusMi: 7, placeLabel: "my saved location", updatedAt: null, selectedIcao24: null, onSelect: () => undefined, loading: false, liveError: null, recordedNote: null, timeZone: "UTC" };

describe("Aircraft page", () => {
  it("counts only what is inside now and lists the rest separately", () => {
    const html = renderToStaticMarkup(<AircraftList {...base} />);
    expect(html).toContain('<span class="strip-count mono">1</span> in radius now');
    expect(html).toContain("Seen in the last hour");
    expect(html).toContain("1 not inside now, so not in the count.");
    expect(html).toContain("BBB222");
  });
  it("describes the aircraft and how often it was netted", () => {
    const html = renderToStaticMarkup(<AircraftList {...base} visits={new Map([["aaa111", 7]])} />);
    for (const text of ["TST1, N99ZZ", "getting closer", "Descending 640 ft/min", "Heading S", "Netted 7 times"]) expect(html).toContain(text);
    expect(renderToStaticMarkup(<AircraftList {...base} />)).not.toContain("Netted");
  });
  it("shows no number, rather than a false zero, when the live feed is down", () => {
    const html = renderToStaticMarkup(<AircraftList {...base} rows={[]} liveError="Aircraft gateway returned 502" />);
    expect(html).toContain('<span class="strip-count mono">—</span>');
    expect(html).toContain("some of these may still be inside");
    expect(html).not.toContain("Nothing inside");
  });
  it("never presents an earlier sighting as a current position in the dock", () => {
    const html = renderToStaticMarkup(<SelectedDock icao24="bbb222" row={earlier[0]!} earlier netted={null} onClose={() => undefined} onDetails={() => undefined} initiallyExpanded={false} />);
    expect(html).toContain("Not in your radius now");
  });
});
