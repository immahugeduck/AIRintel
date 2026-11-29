import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SelectedDock } from "./SelectedDock";
import { AircraftProfilePanel } from "./AircraftProfilePanel";
import { buildRadiusRows } from "../domain/radius-list";
import type { AircraftProfile } from "../domain/profile";

// Synthetic UI vectors only, not real aircraft or registry facts.
const observedAt = "2026-11-08T12:00:00Z";
const missing = { value: null, status: "unknown", evidenceLevel: "unknown", source: "FAA registry", sourceRecordId: null, sourceEffectiveAt: null, matchMethod: null, limitations: [] } as const;
const profile: AircraftProfile = {
  aircraftId: "11111111-1111-4111-8111-111111111111", icao24: "abcdef", observedRegistration: "N99ZZ",
  firstObservedAt: observedAt, lastObservedAt: observedAt, receivedAt: observedAt,
  registryMatch: { status: "unmatched", method: null, snapshotEffectiveAt: null, nNumber: { ...missing, limitations: [] }, manufacturer: { ...missing, limitations: [] }, model: { ...missing, limitations: [] }, serialNumber: { ...missing, limitations: [] }, registrationStatus: { ...missing, limitations: [] }, registeredOwner: { ...missing, limitations: [] } },
  operator: { documentedOperator: { ...missing, limitations: [] }, actualOperatorForFlight: "Unknown" }, statisticsBySource: [],
};

describe("aircraft identity presentation", () => {
  it("shows registration and type already supplied by the live gateway", () => {
    const row = buildRadiusRows([{ icao24: "abcdef", registration: "N99ZZ", callsign: "TEST101", aircraftTypeCode: "TEST", latitude: 1, longitude: 2, observedAt }], [], { latitude: 1, longitude: 2 }, 7)[0]!;
    const html = renderToStaticMarkup(<SelectedDock icao24="abcdef" row={row} netted={null} onClose={() => undefined} onDetails={() => undefined} initiallyExpanded />);
    expect(html).toContain(">TEST101<");
    expect(html).toContain("N99ZZ · TEST · ABCDEF");
    expect(html).toContain("registration and type as broadcast");
  });
  it("keeps genuinely missing provider identity unknown without guessing from callsign", () => {
    const row = buildRadiusRows([{ icao24: "abcdef", callsign: "N99ZZ", latitude: 1, longitude: 2, observedAt }], [], { latitude: 1, longitude: 2 }, 7)[0]!;
    const html = renderToStaticMarkup(<SelectedDock icao24="abcdef" row={row} netted={null} onClose={() => undefined} onDetails={() => undefined} initiallyExpanded />);
    expect(html).toContain("Registration unknown · Type unknown · ABCDEF");
    expect(html).not.toContain("registration and type as broadcast");
  });
  it("collapses to one line with hop buttons and expands to identity and actions", () => {
    const row = buildRadiusRows([{ icao24: "abcdef", registration: "N99ZZ", callsign: "TEST101", aircraftTypeCode: "TEST", latitude: 1, longitude: 2, observedAt, altitudeFt: 10350, groundSpeedKt: 252 }], [], { latitude: 1.01, longitude: 2 }, 7)[0]!;
    const collapsed = renderToStaticMarkup(<SelectedDock icao24="abcdef" row={row} netted={null} onClose={() => undefined} onDetails={() => undefined} onNext={() => undefined} onPrevious={() => undefined} position={{ index: 1, total: 14 }} initiallyExpanded={false} />);
    expect(collapsed).toContain("10,350 ft · 290 mph · 0.7 mi");
    expect(collapsed).toContain("2 of 14");
    expect(collapsed).not.toContain("Replay &amp; profile");
    expect(collapsed).not.toContain('aria-label="Next aircraft" disabled');
    const expanded = renderToStaticMarkup(<SelectedDock icao24="abcdef" row={row} netted={null} onClose={() => undefined} onDetails={() => undefined} onToggleCompare={() => undefined} initiallyExpanded />);
    expect(expanded).toContain("Replay &amp; profile");
    expect(expanded).toContain("Compare path");
  });
  it("does not claim a missing match when a registry match exists", () => {
    const html = renderToStaticMarkup(<AircraftProfilePanel profile={{ ...profile, registryMatch: { ...profile.registryMatch, status: "confirmed" } }} />);
    expect(html).not.toContain("No matched FAA registry record is available");
  });
  it("distinguishes a missing published source from an aircraft with no exact match", () => {
    const html = renderToStaticMarkup(<AircraftProfilePanel profile={{ ...profile, registryMatch: { ...profile.registryMatch, unavailableReason: "no_published_snapshot" } }} />);
    expect(html).toContain("No published FAA registry snapshot is available");
    expect(html).toContain("N99ZZ");
  });
  it("explains when retained identity provenance is unavailable", () => {
    const html = renderToStaticMarkup(<AircraftProfilePanel profile={{ ...profile, registryMatch: { ...profile.registryMatch, unavailableReason: "identity_unverified" } }} />);
    expect(html).toContain("ICAO identity provenance is unavailable");
  });
  it("warns that conflicting registry evidence is withheld instead of displaying an owner", () => {
    const html = renderToStaticMarkup(<AircraftProfilePanel profile={{ ...profile, registryMatch: { ...profile.registryMatch, status: "conflict", unavailableReason: "conflict" } }} />);
    expect(html).toContain("Conflicting FAA identity evidence");
  });
  it("explains missing registry evidence instead of silently presenting all fields as unknown", () => {
    const html = renderToStaticMarkup(<AircraftProfilePanel profile={profile} />);
    expect(html).toContain("No matched FAA registry record is available");
    expect(html).toContain("Registration (provider-reported)");
    expect(html).toContain("N99ZZ");
    expect(html).not.toContain("FAA-verified registration");
  });
});
