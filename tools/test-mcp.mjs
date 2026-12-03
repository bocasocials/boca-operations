// Local check of the ChatGPT connector (netlify/functions/mcp.mjs) against Netlify's local Blobs server.
// Run: node tools/test-mcp.mjs
import { BlobsServer } from "@netlify/blobs/server";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const server = new BlobsServer({ directory: mkdtempSync(join(tmpdir(), "blobs-")), token: "t", port: 8973 });
await server.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ siteID: "local", token: "t", edgeURL: "http://localhost:8973", uncachedEdgeURL: "http://localhost:8973" })).toString("base64");
process.env.MCP_KEY = "mcp-secret"; process.env.TEAM_PASSWORD = "team"; process.env.URL = "https://example.netlify.app";
const { default: mcp } = await import("../netlify/functions/mcp.mjs");
const { default: api } = await import("../netlify/functions/api.mjs");

let n = 0;
const send = async (body, key = "mcp-secret") => {
  const res = await mcp(new Request(`http://x/.netlify/functions/mcp?key=${key}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) }));
  return { status: res.status, data: res.status === 202 ? null : await res.json() };
};
const call = async (name, args = {}) => {
  const r = await send({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } });
  const res = r.data.result; return { error: res.isError ? res.content[0].text : null, data: res.isError ? null : JSON.parse(res.content[0].text) };
};

assert.equal((await send({ jsonrpc: "2.0", id: 0, method: "initialize", params: {} }, "wrong")).status, 401);
const init = await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } } });
assert.equal(init.data.result.protocolVersion, "2025-06-18");
assert.equal((await send({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
const tools = (await send({ jsonrpc: "2.0", id: 2, method: "tools/list" })).data.result.tools;
assert.ok(tools.length >= 12 && tools.every((t) => t.inputSchema && t.description));

const clients = (await call("list_clients")).data;
assert.equal(clients.length, 8);
assert.ok(clients[0].client_link.startsWith("https://example.netlify.app/p/"));

// full approval cycle
let p = (await call("create_post", { client_id: "Big Joe", title: "Born to rap", format: "Reel", links: ["https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view"], caption: "hi", publish_date: "2026-12-08" })).data;
assert.equal(p.stage, "internal");
assert.ok((await call("post_action", { post_id: p.post_id, action: "mark_added_to_notion" })).error);
p = (await call("post_action", { post_id: p.post_id, action: "approve_internally" })).data;
assert.equal(p.stage, "client");
p = (await call("post_action", { post_id: p.post_id, action: "client_requests_changes", note: "Add phone number" })).data;
assert.equal(p.stage, "changes");
p = (await call("post_action", { post_id: p.post_id, action: "new_version", new_links: ["https://drive.google.com/file/d/2ZyXwVuTsRqPoNm/view"] })).data;
assert.equal(p.version, 2); assert.equal(p.stage, "internal");
await call("post_action", { post_id: p.post_id, action: "approve_internally" });

// the team panel sees the same post, and the client portal can approve it
const load = await api(new Request("http://x", { method: "POST", headers: { "x-team-key": "team" }, body: JSON.stringify({ op: "load" }) }));
const loaded = await load.json();
assert.equal(loaded.items[0].title, "Born to rap");
const big = loaded.clients.find((c) => c.id === "bigjoe");
const approve = await api(new Request("http://x", { method: "POST", body: JSON.stringify({ op: "clientAction", token: big.token, id: p.post_id, action: "approve" }) }));
assert.equal(approve.status, 200);
assert.equal((await call("get_post", { post_id: p.post_id })).data.stage, "approved");
assert.equal((await call("post_action", { post_id: p.post_id, action: "mark_added_to_notion" })).data.stage, "history");

// overview + list
const ov = (await call("overview")).data;
assert.equal(ov.clients.find((c) => c.client_id === "bigjoe").history, 1);
assert.equal((await call("list_posts", { stage: "history" })).data.length, 1);

// tracker
let t = await call("update_tracker", { client_id: "dawn", status: "at_risk", deliverable: { month: "2026-12", key: "shoot", status: "scheduled", note: "Dec 9" }, add_video_week: { week_start: "2026-12-09", videos: 2 }, add_todo: "Book studio", add_update: "Shoot moved", metricool: { week_start: "2026-12-07", scheduled: true } });
assert.equal(t.error, null);
let tr = (await call("get_tracker", { client_id: "dawn", month: "2026-12" })).data;
assert.equal(tr.status, "at_risk"); assert.equal(tr.deliverables.shoot.status, "scheduled");
assert.equal(tr.video_weeks[0].week_start, "2026-12-07"); assert.equal(tr.video_weeks[0].videos.length, 2);
const vid = tr.video_weeks[0].videos[0].video_id;
await call("update_tracker", { client_id: "dawn", set_video: { week_start: "2026-12-07", video_id: vid, title: "Ep 2", status: "delivered" }, complete_todo: tr.next_week_todos[0].todo_id });
tr = (await call("get_tracker", { client_id: "dawn", month: "2026-12" })).data;
assert.equal(tr.video_weeks[0].videos[0].status, "delivered"); assert.equal(tr.next_week_todos[0].done, true);

// clients
const nc = (await call("create_client", { name: "New Co" })).data;
await call("rename_client", { client_id: nc.client_id, name: "New Co 2" });
assert.ok((await call("delete_client", { client_id: "bigjoe", confirm: false })).error);
assert.equal((await call("delete_client", { client_id: "bigjoe", confirm: true })).data.posts_removed, 1);
assert.ok((await call("list_clients")).data.some((c) => c.name === "New Co 2"));
assert.ok((await call("get_post", { post_id: "nope" })).error);

await server.stop();
console.log("mcp ok");
