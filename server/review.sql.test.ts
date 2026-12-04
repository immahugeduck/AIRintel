import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { createApp } from "./app.js";
import type { Queryable } from "./db.js";

it("persists review metadata across API instances and isolates accounts", async () => {
  const pg = await PGlite.create();
  try {
    await pg.exec("create schema airintel_private; create role authenticated; create role anonymous;");
    for (const migration of ["0004_access_grants", "0006_account_encounters", "0010_review_items"]) {
      await pg.exec(readFileSync(new URL(`../db/migrations/${migration}.sql`, import.meta.url), "utf8"));
    }
    await pg.exec(readFileSync(new URL("../db/repeatable/R__lock_down_browser_roles.sql", import.meta.url), "utf8"));
    const db: Queryable = { query: (sql, args) => pg.query(sql, [...(args ?? [])]) };
    const alice = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";
    const bob = "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
    await pg.query("insert into airintel_private.access_grants(user_id, scopes) values ($1, '{history}'), ($2, '{history}')", [alice, bob]);
    const app = () => createApp({ db, adsb: null, allowedOrigins: new Set(["http://localhost"]), verifier: async (token) => token === alice || token === bob ? { id: token, email: null } : null });
    const call = (token: string, method = "GET", suffix = "", body?: object) => app().request(`/history?action=review${suffix}`, {
      method, headers: { Origin: "http://localhost", Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    // An identifier-only review test vector. No aircraft or encounters are seeded.
    const target = { kind: "aircraft", key: "000000" };
    expect((await call("invalid")).status).toBe(401);
    expect((await call(alice, "PUT", "", { ...target, operation: "save" })).status).toBe(204);
    expect((await call(alice, "PUT", "", { ...target, operation: "edit", tags: ["Check", "check"], note: "Review note", status: "reviewed" })).status).toBe(204);
    expect((await call(alice, "PUT", "", { ...target, operation: "save" })).status).toBe(204);
    expect(await (await call(alice, "GET", "&tag=check&status=reviewed&q=review")).json()).toMatchObject({ items: [{ ...target, tags: ["check"], note: "Review note" }] });
    expect(await (await call(alice, "GET", "&status=pending")).json()).toMatchObject({ items: [] });
    expect(await (await call(bob)).json()).toMatchObject({ items: [] });
    expect((await call(bob, "DELETE", "&kind=aircraft&key=000000")).status).toBe(204);
    expect((await call(alice, "PUT", "", { kind: "encounter", key: alice, operation: "save" })).status).toBe(404);
    expect((await call(alice, "PUT", "", { ...target, operation: "edit", tags: [], note: "x".repeat(2001), status: "reviewed" })).status).toBe(400);
    expect(await (await call(alice, "GET", "&mode=marks")).json()).toEqual([target]);
    expect((await call(alice, "DELETE", "&kind=aircraft&key=000000")).status).toBe(204);
    expect(await (await call(alice)).json()).toMatchObject({ items: [] });
    expect((await pg.query("select relrowsecurity from pg_class where oid = 'airintel_private.review_items'::regclass")).rows).toEqual([{ relrowsecurity: true }]);
    expect((await pg.query("select has_table_privilege('authenticated', 'airintel_private.review_items', 'select') as allowed")).rows).toEqual([{ allowed: false }]);
  } finally {
    await pg.close();
  }
}, 30_000);
