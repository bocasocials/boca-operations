// Local check of netlify/functions/api.mjs against Netlify's local Blobs server.
// Run: node tools/test-api.mjs
import { BlobsServer } from "@netlify/blobs/server";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const server = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), "blobs-")), token: "t", port: 8971 });
await server.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({
  siteID: "local", token: "t", edgeURL: "http://localhost:8971", uncachedEdgeURL: "http://localhost:8971",
})).toString("base64");
process.env.TEAM_PASSWORD = "secret-pass";
const { default: api } = await import("../netlify/functions/api.mjs");

const call = async (body, key) => {
  const res = await api(new Request("http://x/.netlify/functions/api", {
    method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-team-key": key } : {}) }, body: JSON.stringify(body),
  }));
  return { status: res.status, data: await res.json() };
};

// team password
assert.equal((await call({ op: "load" })).status, 401);
assert.equal((await call({ op: "load" }, "wrong")).status, 401);
const first = await call({ op: "load" }, "secret-pass");
assert.equal(first.status, 200);
assert.equal(first.data.clients.length, 8);
const big = first.data.clients.find((c) => c.id === "bigjoe");
assert.ok(big.token && big.token.length === 10);

// create a post, send it to the client
const item = { id: "p1", client: "bigjoe", title: "Born to rap", format: "Reel", status: "internal", log: [{ t: "created", at: 1 }] };
let r = await call({ op: "upsertItem", item }, "secret-pass");
assert.equal(r.data.item.rev, 1);
// internal note must stay private
r = await call({ op: "upsertItem", item: { ...r.data.item, log: [...r.data.item.log, { t: "chg_internal", at: 2, text: "team only" }] } }, "secret-pass");
r = await call({ op: "upsertItem", item: { ...r.data.item, status: "client", seen: 1, log: [...r.data.item.log, { t: "ok_internal", at: 3 }] } }, "secret-pass");
const teamCopy = r.data.item;

// client sees it with the token, other tokens see nothing
let p = await call({ op: "portal", token: big.token });
assert.equal(p.data.client.name, "Big Joe");
assert.equal(p.data.items.length, 1);
assert.ok(!p.data.items[0].log.some((l) => l.t === "chg_internal"), "internal note leaked");
assert.equal((await call({ op: "portal", token: "nope" })).status, 404);
const lady = first.data.clients.find((c) => c.id === "ladylegal");
assert.equal((await call({ op: "portal", token: lady.token })).data.items.length, 0);
// a client cannot act on someone else's post
assert.equal((await call({ op: "clientAction", token: lady.token, id: "p1", action: "approve" })).status, 409);

// client requests changes
p = await call({ op: "clientAction", token: big.token, id: "p1", action: "changes", text: "Add our phone number" });
assert.equal(p.data.items[0].status, "changes");
// second action is refused (already changed)
assert.equal((await call({ op: "clientAction", token: big.token, id: "p1", action: "approve" })).status, 409);

// team saving a stale copy gets a conflict instead of erasing the client's request
r = await call({ op: "upsertItem", item: { ...teamCopy, title: "stale edit" } }, "secret-pass");
assert.equal(r.status, 409);
assert.equal(r.data.item.status, "changes");

// clients: add, rename, delete (removes posts too)
r = await call({ op: "upsertClient", client: { id: "new-1", name: "New Client" } }, "secret-pass");
assert.ok(r.data.client.token);
await call({ op: "upsertClient", client: { id: "new-1", name: "Renamed" } }, "secret-pass");
await call({ op: "saveTracker", clientId: "bigjoe", data: { pace: "ahead" } }, "secret-pass");
await call({ op: "deleteClient", id: "bigjoe" }, "secret-pass");
const after = await call({ op: "load" }, "secret-pass");
assert.ok(!after.data.clients.some((c) => c.id === "bigjoe"));
assert.equal(after.data.items.length, 0);
assert.equal(after.data.tracker.bigjoe, undefined);
assert.equal(after.data.clients.find((c) => c.id === "new-1").name, "Renamed");

await server.stop();
console.log("api ok");
