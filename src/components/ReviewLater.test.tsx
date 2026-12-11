import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { reviewFilterSchema, reviewMetadataSchema, reviewTargetKey } from "../domain/review";
import { ReviewLater, ReviewStar, starIsBusy, useReviewChange } from "./ReviewLater";

function SavedView({ account }: { account: string | null }) {
  const change = useReviewChange(account ?? "");
  return <ReviewLater account={account} change={change} onOpen={() => {}} onSignIn={() => {}} />;
}

describe("Review Later controls", () => {
  it("exposes a named native toggle and its current pressed state", () => {
    const props = { label: "Bookmark encounter", pending: false, onToggle: () => {} };
    expect(renderToStaticMarkup(<ReviewStar {...props} saved />)).toContain('aria-label="Bookmark encounter" aria-pressed="true"');
    expect(renderToStaticMarkup(<ReviewStar {...props} saved={false} pending />)).toContain('aria-pressed="false" disabled=""');
  });

  it("keeps the star clickable after the saved-marks load fails, and disabled only while loading or saving", () => {
    const idle = { isPending: false, isFetching: false };
    expect(starIsBusy(true, idle, false)).toBe(false); // loaded, or failed (isError): still clickable
    expect(starIsBusy(true, { isPending: true, isFetching: true }, false)).toBe(true); // first load
    expect(starIsBusy(true, { isPending: false, isFetching: true }, false)).toBe(true); // reload
    expect(starIsBusy(true, idle, true)).toBe(true); // save/remove in flight
    expect(starIsBusy(false, { isPending: true, isFetching: false }, false)).toBe(false); // guests may tap to sign in
  });

  it("prompts guests to sign in and gives members labeled search and filters", () => {
    const client = new QueryClient();
    const render = (account: string | null) => renderToStaticMarkup(<QueryClientProvider client={client}><SavedView account={account} /></QueryClientProvider>);
    expect(render(null)).toContain("Sign in to view saved items");
    expect(render("account")).toContain('type="search"');
    expect(render("account")).toContain("Review status");
    expect(render("account")).toContain("All items");
  });

  it("namespaces review keys and normalizes removable tags", () => {
    expect(reviewTargetKey({ kind: "aircraft", key: "000000" })).toBe("aircraft:000000");
    expect(reviewTargetKey({ kind: "encounter", key: "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa" })).toMatch(/^encounter:/);
    expect(reviewMetadataSchema.parse({ tags: [" Check ", "check"], note: "  ", status: "pending" })).toEqual({ tags: ["check"], note: "", status: "pending" });
    expect(reviewMetadataSchema.safeParse({ tags: ["bad,tag"], note: "", status: "pending" }).success).toBe(false);
    expect(reviewFilterSchema.safeParse({ page: "-1" }).success).toBe(false);
  });
});
