import { describe, expect, it } from "vitest";
import { evaluateBudget, describeCollectionHealth } from "./health-baseline";
describe("advisory budget", () => {
  it("never treats an unavailable charge as zero", () => {
    for (const input of [null, NaN, Infinity, -1]) expect(evaluateBudget(input)).toBe("unknown");
    expect(evaluateBudget(0)).toBe("normal");
    expect(evaluateBudget(2.99)).toBe("normal");
    expect(evaluateBudget(3)).toBe("warning");
    expect(evaluateBudget(4.99)).toBe("warning");
    expect(evaluateBudget(5)).toBe("over-target");
  });
});
describe("collection health", () => {
  it("does not interpret a failed or partial sweep as empty airspace", () => {
    expect(describeCollectionHealth("active", "provider_error", {lastSuccessAt:"2026-12-04T00:00:00Z",staleAfterMinutes:15}, new Date("2026-12-04T00:01:00Z"))).toBe("degraded");
    expect(describeCollectionHealth("active", "partial", {lastSuccessAt:"2026-12-04T00:00:00Z",staleAfterMinutes:15}, new Date("2026-12-04T00:01:00Z"))).toBe("degraded");
    expect(describeCollectionHealth("active", "ok", {lastSuccessAt:"2026-12-04T00:00:00Z",staleAfterMinutes:15}, new Date("2026-12-04T00:01:00Z"))).toBe("healthy");
    expect(describeCollectionHealth("active", null, {lastSuccessAt:"2026-12-04T00:00:00Z",staleAfterMinutes:15}, new Date("2026-12-04T00:01:00Z"))).toBe("unknown");
    expect(describeCollectionHealth("stale", "ok", {lastSuccessAt:"2026-12-04T00:00:00Z",staleAfterMinutes:15}, new Date("2026-12-04T00:01:00Z"))).toBe("stale");
    expect(describeCollectionHealth("paused", "ok", {lastSuccessAt:"2026-12-04T00:00:00Z",staleAfterMinutes:15}, new Date("2026-12-04T00:01:00Z"))).toBe("paused");
    expect(describeCollectionHealth("pending", null, {lastSuccessAt:"2026-12-04T00:00:00Z",staleAfterMinutes:15}, new Date("2026-12-04T00:01:00Z"))).toBe("pending");
  });
});
it("does not keep cached responses healthy after freshness expires", () => {
  const now = new Date("2026-12-04T00:20:00Z");
  expect(describeCollectionHealth("active", "ok", {lastSuccessAt:"2026-12-04T00:00:00Z", staleAfterMinutes:15}, now)).toBe("stale");
  expect(describeCollectionHealth("active", "ok", {lastSuccessAt:null, staleAfterMinutes:15}, now)).toBe("unknown");
  expect(describeCollectionHealth("active", "ok", {lastSuccessAt:"invalid", staleAfterMinutes:15}, now)).toBe("unknown");
});
