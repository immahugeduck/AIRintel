import { describe, expect, it } from "vitest";
import { LIVE_GRACE_MS, isFeedLost } from "./live-feed";

describe("isFeedLost", () => {
  const answered = 1_000_000;
  it("keeps the last answer through the grace period, then drops it", () => {
    expect(isFeedLost(true, answered, answered + LIVE_GRACE_MS)).toBe(false);
    expect(isFeedLost(true, answered, answered + LIVE_GRACE_MS + 1)).toBe(true);
  });
  it("never drops a feed that is answering, however long the tab slept", () => {
    expect(isFeedLost(false, answered, answered + 10 * LIVE_GRACE_MS)).toBe(false);
  });
  it("treats a feed that fails without ever answering as lost", () => {
    expect(isFeedLost(true, 0, answered)).toBe(true);
  });
});
