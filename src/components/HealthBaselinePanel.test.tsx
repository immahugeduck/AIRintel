import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HealthBaselinePanel } from "./HealthBaselinePanel";
import type { NetControlState } from "../lib/use-net";
describe("health baseline panel", () => {
  it("shows unknown costs and advisory-only thresholds", () => {
    const html = renderToStaticMarkup(<HealthBaselinePanel state={{kind:"signed-out"}} />);
    expect(html).toContain("Unknown");
    expect(html).toContain("$3");
    expect(html).toContain("$5");
    expect(html).toContain("never stops collection");
    expect(html).toContain("Sign in");
  });
  it("distinguishes failed sweep from empty airspace", () => {
    const timestamp = new Date(Date.now()-60_000).toISOString();
    const state: NetControlState = {kind:"ready",data:{watchArea:null,receivedAt:timestamp,net:{state:"active",lastSuccessAt:timestamp,lastPolledAt:timestamp,lastPollStatus:"partial",staleAfterMinutes:15}}};
    const html = renderToStaticMarkup(<HealthBaselinePanel state={state} />);
    expect(html).toContain("Degraded");
    expect(html).toContain("does not establish empty airspace");
    expect(html).toContain("Last successful");
  });
});
