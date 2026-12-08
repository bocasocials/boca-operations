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
assert.equal(p.stage, "internal"); assert.equal(p.type, "video");
const des = (await call("create_post", { client_id: "bigjoe", title: "Combo art", type: "design", format: "Carousel", links: ["https://drive.google.com/file/d/1a/view", "https://drive.google.com/file/d/1b/view"] })).data;
assert.equal(des.type, "design");
assert.equal((await call("list_posts", { type: "design" })).data.length, 1);
assert.equal((await call("list_posts", { type: "video" })).data.length, 1);
await call("delete_post", { post_id: des.post_id, confirm: true });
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
let t = await call("update_tracker", { client_id: "dawn", status: "at_risk",
  deliverables: [{ month: "2026-12", key: "shoot", status: "scheduled", note: "Dec 9" }, { month: "2026-12", key: "scripts", status: "delivered" }],
  add_video_weeks: [{ week_start: "2026-12-09", videos: 2, titles: ["Ep 2"] }, { week_start: "2026-12-14", videos: 1 }],
  todos: [{ text: "Book studio" }], updates: [{ text: "Shoot moved", date: "2026-12-01" }], metricool: [{ week_start: "2026-12-07", scheduled: true }] });
assert.equal(t.error, null, t.error);
let tr = (await call("get_tracker", { client_id: "dawn", month: "2026-12" })).data;
assert.equal(tr.status, "at_risk"); assert.equal(tr.deliverables["2026-12"].shoot.status, "scheduled"); assert.equal(tr.deliverables["2026-12"].scripts.status, "delivered");
assert.equal(tr.video_weeks[0].week_start, "2026-12-07"); assert.equal(tr.video_weeks[0].videos.length, 2); assert.equal(tr.video_weeks[0].videos[0].title, "Ep 2");
assert.equal(tr.metricool_weeks[0].start, "2026-12-07"); assert.equal(tr.metricool_weeks[0].scheduled, true);
await call("update_tracker", { client_id: "dawn", metricool: [{ schedule_id: tr.metricool_weeks[0].schedule_id, week_start: "2026-12-08", week_end: "2026-12-12" }, { week_start: "2026-12-15" }] });
let mw = (await call("get_tracker", { client_id: "dawn" })).data.metricool_weeks;
assert.equal(mw.length, 2); assert.equal(mw[0].end, "2026-12-12"); assert.equal(mw[0].scheduled, true); assert.equal(mw[1].end, "2026-12-21");
await call("update_tracker", { client_id: "dawn", metricool: [{ schedule_id: mw[1].schedule_id, remove: true }] });
assert.equal((await call("get_tracker", { client_id: "dawn" })).data.metricool_weeks.length, 1);
const vid = tr.video_weeks[0].videos[0].video_id;
t = await call("update_tracker", { client_id: "dawn",
  videos: [{ week_start: "2026-12-07", video_id: vid, status: "delivered" }, { week_start: "2026-12-07", title: "Bonus" }],
  edit_video_weeks: [{ week_start: "2026-12-07", delivery_date: "2026-12-11" }], remove_video_weeks: ["2026-12-14"],
  todos: [{ todo_id: tr.next_week_todos[0].todo_id, text: "Book studio B", done: true }],
  updates: [{ update_id: tr.updates[0].update_id, text: "Shoot moved to Dec 9" }] });
assert.equal(t.error, null, t.error);
tr = (await call("get_tracker", { client_id: "dawn", month: "all" })).data;
assert.equal(tr.video_weeks.length, 1); assert.equal(tr.video_weeks[0].delivery_date, "2026-12-11"); assert.equal(tr.video_weeks[0].videos.length, 3);
assert.equal(tr.video_weeks[0].videos[0].status, "delivered");
assert.equal(tr.next_week_todos[0].done, true); assert.equal(tr.next_week_todos[0].text, "Book studio B");
assert.equal(tr.updates[0].text, "Shoot moved to Dec 9");
assert.equal((await call("update_tracker", { client_id: "dawn", videos: [{ week_start: "2026-12-07", video_id: vid, status: "waiting_client" }], deliverables: [{ month: "2026-12", key: "designs", status: "waiting_internal" }] })).error, null);
await call("update_tracker", { client_id: "dawn", videos: [{ week_start: "2026-12-07", video_id: vid, status: "delivered" }] });
await call("update_tracker", { client_id: "dawn", updates: [{ update_id: tr.updates[0].update_id, remove: true }], todos: [{ todo_id: tr.next_week_todos[0].todo_id, remove: true }] });
tr = (await call("get_tracker", { client_id: "dawn" , month: "all"})).data;
assert.equal(tr.updates.length, 0); assert.equal(tr.next_week_todos.length, 0);
assert.ok((await call("update_tracker", { client_id: "dawn", videos: [{ week_start: "2027-05-03", title: "x" }] })).error);
const tov = (await call("tracker_overview", { month: "2026-12" })).data;
const dawn = tov.clients.find((c) => c.client_id === "dawn");
assert.equal(dawn.videos_planned, 3); assert.equal(dawn.videos_delivered, 1); assert.equal(dawn.deliverables.shoot.status, "scheduled");

const vo = (await call("videos_overview", { client_id: "dawn", weeks_back: 26, weeks_ahead: 26 })).data;
assert.ok(Array.isArray(vo.clients[0].weeks) && Array.isArray(vo.late) && Array.isArray(vo.due_next_2_weeks));
assert.equal(vo.clients[0].client_id, "dawn");

// clients
const nc = (await call("create_client", { name: "New Co" })).data;
await call("rename_client", { client_id: nc.client_id, name: "New Co 2" });
assert.ok((await call("delete_client", { client_id: "bigjoe", confirm: false })).error);
assert.equal((await call("delete_client", { client_id: "bigjoe", confirm: true })).data.posts_removed, 1);
assert.ok((await call("list_clients")).data.some((c) => c.name === "New Co 2"));
assert.ok((await call("get_post", { post_id: "nope" })).error);

await server.stop();
console.log("mcp ok");
