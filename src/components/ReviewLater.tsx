import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { changeReview, fetchReviewMarks, fetchReviewPage } from "../api/review";
import {
  reviewFilterSchema, reviewMetadataSchema, reviewTargetKey,
  type ReviewFilters, type ReviewItem, type ReviewMetadata, type ReviewTarget,
} from "../domain/review";

const reviewKey = (account: string) => ["review", account] as const;
const queryOptions = { retry: false, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false } as const;
type Change = { target: ReviewTarget; action: "save" | "remove" | ReviewMetadata };

export function useReviewMarks(account: string | null, enabled: boolean) {
  return useQuery({
    ...queryOptions, queryKey: [...reviewKey(account ?? ""), "marks"],
    queryFn: ({ signal }) => fetchReviewMarks(account!, signal), enabled: !!account && enabled,
  });
}

export function useReviewChange(account: string) {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({ account, target, action }: Change & { account: string }) => changeReview(account, target, action),
    onSuccess: (_, input) => client.invalidateQueries({ queryKey: reviewKey(input.account) }),
  });
  return { ...mutation, mutate: (change: Change) => mutation.mutate({ ...change, account }) };
}

/**
 * Whether the star must be disabled. Only while the saved-marks list is loading or a change is in flight. A failed
 * marks load must NOT keep it disabled: with retries off and an infinite stale time that left every star dead until
 * a full page reload (this is what users saw when /api/history?action=review answered 500).
 */
export function starIsBusy(signedIn: boolean, marks: { isPending: boolean; isFetching: boolean }, changePending: boolean) {
  return signedIn && (marks.isPending || marks.isFetching || changePending);
}

export function ReviewStar({ label, saved, pending, onToggle }: {
  label: string; saved: boolean; pending: boolean; onToggle: () => void;
}) {
  return <button type="button" className="button button-ghost review-star" aria-label={label}
    aria-pressed={saved} disabled={pending} onClick={onToggle}><span aria-hidden="true">{saved ? "★" : "☆"}</span></button>;
}

const statusLabel = { pending: "To review", reviewed: "Reviewed" } as const;

function ReviewCard({ item, saving, onChange, onOpen }: {
  item: ReviewItem; saving: boolean; onChange: (change: Change) => void; onOpen: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [validation, setValidation] = useState("");
  const title = item.registration ?? item.callsign ?? item.icao24?.toUpperCase() ?? "Unknown aircraft";
  const canOpen = item.kind === "aircraft" || !!item.visit;

  const edit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const result = reviewMetadataSchema.safeParse({
      tags: String(values.get("tags")).split(",").map((tag) => tag.trim()).filter(Boolean),
      note: values.get("note"), status: values.get("status"),
    });
    if (!result.success) {
      setValidation("Use up to 10 comma-separated tags, 32 characters each, and a note up to 2,000 characters.");
      return;
    }
    setValidation("");
    onChange({ target: { kind: item.kind, key: item.key }, action: result.data });
  };

  return <li className="review-card">
    <h3>{title}</h3>
    <p className="muted">{item.kind === "aircraft" ? "Aircraft" : "Encounter"} · {statusLabel[item.status]}
      {item.visit && <> · Observed entry {new Date(item.visit.enteredAt).toLocaleString()}</>}</p>
    {item.kind === "encounter" && !item.visit && <p>Recorded encounter availability is Unknown.</p>}
    {item.tags.length > 0 && <p className="review-text">User tags · {item.tags.join(", ")}</p>}
    {item.note && <p className="review-text"><strong>User observation</strong>{" "}{item.note}</p>}
    <div className="review-actions">
      {canOpen && <button type="button" className="button button-primary" onClick={onOpen}>{item.kind === "aircraft" ? "Aircraft history" : "Replay encounter"}</button>}
      <button type="button" className="button button-ghost" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? "Close editor" : "Edit review"}</button>
      <button type="button" className="button button-ghost" disabled={saving} onClick={() => onChange({ target: { kind: item.kind, key: item.key }, action: "remove" })}>Remove</button>
    </div>
    {editing && <form className="review-form" onSubmit={edit}>
      <label>Review status<select name="status" defaultValue={item.status}>
        <option value="pending">To review</option><option value="reviewed">Reviewed</option>
      </select></label>
      <label>Tags (comma-separated)<input name="tags" defaultValue={item.tags.join(", ")} maxLength={340} /></label>
      <label>User observation<textarea name="note" defaultValue={item.note} rows={3} maxLength={2000} /></label>
      {validation && <p role="alert">{validation}</p>}
      <button type="submit" className="button button-primary" disabled={saving}>{saving ? "Saving…" : "Save review"}</button>
    </form>}
  </li>;
}

export function ReviewLater({ account, change, onOpen, onSignIn }: {
  account: string | null; change: ReturnType<typeof useReviewChange>; onOpen: (item: ReviewItem) => void; onSignIn: () => void;
}) {
  const [filters, setFilters] = useState<ReviewFilters>({ page: 0 });
  const [validation, setValidation] = useState("");
  const page = useQuery({
    ...queryOptions, queryKey: [...reviewKey(account ?? ""), "page", filters],
    queryFn: ({ signal }) => fetchReviewPage(account!, filters, signal), enabled: !!account,
    staleTime: 0, refetchOnMount: "always",
  });
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(event.currentTarget)].filter(([, value]) => value !== ""));
    const result = reviewFilterSchema.safeParse(values);
    if (!result.success) { setValidation("Enter a single tag of up to 32 characters."); return; }
    setValidation("");
    setFilters(result.data);
  };

  return <section className="panel review-panel" aria-labelledby="review-heading">
    <header className="panel-header"><h2 id="review-heading">Review Later</h2></header>
    {!account ? <button type="button" className="button button-primary" onClick={onSignIn}>Sign in to view saved items</button> : <>
      <form className="review-form review-filters" onSubmit={apply}>
        <label>Search saved items<input name="q" type="search" maxLength={100} placeholder="Aircraft, tags, or notes" /></label>
        <label>Tag<input name="tag" maxLength={32} /></label>
        <label>Review status<select name="status"><option value="">All statuses</option><option value="pending">To review</option><option value="reviewed">Reviewed</option></select></label>
        <label>Item type<select name="kind"><option value="">All items</option><option value="aircraft">Aircraft</option><option value="encounter">Encounters</option></select></label>
        <button type="submit" className="button button-primary">Apply filters</button>
      </form>
      {validation && <p role="alert">{validation}</p>}
      {change.isSuccess && change.variables.account === account && <p role="status">{change.variables.action === "remove" ? "Item removed." : "Review saved."}</p>}
      {page.isPending && <p role="status">Loading saved items…</p>}
      {page.isError && <p role="alert">{page.error.message} <button type="button" className="button button-ghost" onClick={() => void page.refetch()}>Retry</button></p>}
      {page.data?.items.length === 0 && <p>No saved items match these filters.</p>}
      <ul className="review-items">{page.data?.items.map((item) =>
        <ReviewCard key={reviewTargetKey(item)} item={item} saving={change.isPending} onChange={(next) => change.mutate(next)} onOpen={() => onOpen(item)} />)}</ul>
      <div className="review-actions">
        {filters.page > 0 && <button type="button" className="button button-ghost" onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>Previous page</button>}
        {page.data?.hasMore && <button type="button" className="button button-ghost" onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Next page</button>}
      </div>
    </>}
  </section>;
}
