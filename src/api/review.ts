import { z } from "zod";
import { reviewPageSchema, reviewTargetSchema, type ReviewFilters, type ReviewMetadata, type ReviewTarget } from "../domain/review";
import { historyApiEndpoint, resolveApiUrl } from "../lib/api-url";
import { getAccessToken } from "../lib/auth";

async function request(account: string, params: Record<string, string>, options: RequestInit = {}) {
  const token = await getAccessToken();
  if (!token) throw new Error("Sign in to use Review Later.");
  // Bind an in-flight request to the account that initiated it. The API still verifies the JWT.
  const subject = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown };
  if (subject.sub !== account) throw new Error("Your account changed. Open Review Later again.");
  const url = resolveApiUrl(historyApiEndpoint());
  url.search = new URLSearchParams({ action: "review", ...params }).toString();
  const response = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (response.status === 401) throw new Error("Your session expired. Sign in again.");
  if (response.status === 403) throw new Error("Review Later requires history access.");
  if (response.status === 404) throw new Error("This item is no longer available. Refresh Review Later.");
  if (response.status === 429) throw new Error("Too many requests. Try again shortly.");
  if (!response.ok) throw new Error("Review Later is unavailable. Try again.");
  return response;
}

export async function fetchReviewMarks(account: string, signal: AbortSignal) {
  return z.array(reviewTargetSchema).parse(await (await request(account, { mode: "marks" }, { signal })).json());
}

export async function fetchReviewPage(account: string, filters: ReviewFilters, signal: AbortSignal) {
  const { q, tag, status, kind, page } = filters;
  return reviewPageSchema.parse(await (await request(account, {
    page: String(page), ...(q ? { q } : {}), ...(tag ? { tag } : {}),
    ...(status ? { status } : {}), ...(kind ? { kind } : {}),
  }, { signal })).json());
}

export async function changeReview(account: string, target: ReviewTarget, action: "save" | "remove" | ReviewMetadata) {
  if (action === "remove") {
    await request(account, target, { method: "DELETE" });
    return;
  }
  await request(account, {}, { method: "PUT", body: JSON.stringify(action === "save"
    ? { ...target, operation: "save" }
    : { ...target, operation: "edit", ...action }) });
}
