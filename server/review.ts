import type { AppContext } from "./http.js";
import { iso, type Queryable } from "./db.js";
import { reviewFilterSchema, reviewTargetSchema, reviewWriteSchema } from "../src/domain/review.js";
import type { NettedVisit } from "../src/domain/netted.js";
import { nmToMiles } from "../src/domain/units.js";

const PAGE_SIZE = 30;
type ReviewRow = {
  kind: "aircraft" | "encounter"; key: string; tags: string[]; note: string; status: string;
  icao24: string | null; callsign: string | null; registration: string | null;
  entered_at: Date | null; last_seen_in_radius_at: Date | null; observation_count: number;
  closest_approach_nm: number; center_latitude: number; center_longitude: number; radius_nm: number;
  last_outside_before_entry_at: string | null; first_outside_after_exit_at: string | null;
};

export async function readReview(c: AppContext, db: Queryable) {
  const userId = c.get("user").id;
  if (c.req.query("mode") === "marks") {
    const { rows } = await db.query(
      "select kind, target_key as key from airintel_private.review_items where user_id = $1",
      [userId],
    );
    return c.json(rows);
  }
  const filters = reviewFilterSchema.safeParse(c.req.query());
  if (!filters.success) return c.json({ error: "invalid_review_filters" }, 400);
  const { q, tag, status, kind, page } = filters.data;
  const { rows } = await db.query<ReviewRow>(
    `select r.kind, r.target_key as key, r.status, r.tags, r.note,
            case when r.kind = 'aircraft' then r.target_key else e.icao24 end as icao24,
            coalesce(e.callsign, t.last_callsign) as callsign,
            coalesce(e.registration, t.last_registration) as registration,
            e.entered_at, e.last_seen_in_radius_at, e.observation_count, e.closest_approach_nm,
            e.center_latitude, e.center_longitude, e.radius_nm,
            to_jsonb(e)->>'last_outside_before_entry_at' as last_outside_before_entry_at,
            to_jsonb(e)->>'first_outside_after_exit_at' as first_outside_after_exit_at
       from airintel_private.review_items r
       left join airintel_private.encounters e
         on e.id = (case when r.kind = 'encounter' then r.target_key end)::uuid and e.user_id = r.user_id
       left join airintel_private.user_aircraft_tallies t
         on r.kind = 'aircraft' and t.icao24 = r.target_key and t.user_id = r.user_id
      where r.user_id = $1 and ($2::text is null or r.kind = $2)
        and ($3::text is null or r.status = $3)
        and ($4::text is null or r.tags @> array[$4])
        and ($5::text is null or strpos(lower(concat_ws(' ', r.target_key, e.icao24, e.callsign,
          e.registration, t.last_callsign, t.last_registration, array_to_string(r.tags, ' '), r.note)), lower($5)) > 0)
      order by r.saved_at desc, r.kind, r.target_key limit $6 offset $7`,
    [userId, kind ?? null, status ?? null, tag ?? null, q || null, PAGE_SIZE + 1, PAGE_SIZE * page],
  );
  return c.json({
    items: rows.slice(0, PAGE_SIZE).map((row) => {
      const { kind, key, status, tags, note, icao24, callsign, registration } = row;
      const visit: NettedVisit | null = row.entered_at && row.last_seen_in_radius_at ? {
        id: key, enteredAt: iso(row.entered_at)!, lastSeenInRadiusAt: iso(row.last_seen_in_radius_at)!,
        observationCount: row.observation_count, closestMi: nmToMiles(row.closest_approach_nm),
        centerLatitude: row.center_latitude, centerLongitude: row.center_longitude, radiusMi: nmToMiles(row.radius_nm),
        enteredAfter: iso(row.last_outside_before_entry_at), exitedBefore: iso(row.first_outside_after_exit_at),
      } : null;
      return { kind, key, status, tags, note, icao24, callsign, registration, visit };
    }),
    hasMore: rows.length > PAGE_SIZE,
  });
}

export async function writeReview(c: AppContext, db: Queryable) {
  const input = reviewWriteSchema.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: "invalid_review_item" }, 400);
  const userId = c.get("user").id;
  const { kind, key } = input.data;
  if (input.data.operation === "edit") {
    const { status, tags, note } = input.data;
    const { rows } = await db.query(
      `update airintel_private.review_items set status = $4, tags = $5, note = $6
        where user_id = $1 and kind = $2 and target_key = $3 returning target_key`,
      [userId, kind, key, status, tags, note],
    );
    return rows.length ? c.body(null, 204) : c.json({ error: "review_item_not_found" }, 404);
  }
  const { rows } = await db.query(
    `with eligible as (
       select $1::uuid as user_id, $2::text as kind, $3::text as target_key
       where $2 = 'aircraft' or exists (
         select 1 from airintel_private.encounters where user_id = $1 and id = (case when $2 = 'encounter' then $3 end)::uuid
       )
     ), saved as (
       insert into airintel_private.review_items (user_id, kind, target_key)
       select user_id, kind, target_key from eligible on conflict do nothing
     ) select target_key from eligible`,
    [userId, kind, key],
  );
  return rows.length ? c.body(null, 204) : c.json({ error: "encounter_not_found" }, 404);
}

export async function deleteReview(c: AppContext, db: Queryable) {
  const target = reviewTargetSchema.safeParse(c.req.query());
  if (!target.success) return c.json({ error: "invalid_review_item" }, 400);
  await db.query("delete from airintel_private.review_items where user_id = $1 and kind = $2 and target_key = $3",
    [c.get("user").id, target.data.kind, target.data.key]);
  return c.body(null, 204);
}
