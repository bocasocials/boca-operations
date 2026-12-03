// ChatGPT connector (MCP over HTTP) for Boca Socials Operations.
// URL: https://<site>/.netlify/functions/mcp?key=<MCP_KEY>
// Gives an AI assistant the same powers as the team panel: clients, posts and approvals, client links, tracker.
import { getStore } from "@netlify/blobs";

const SITE_URL = () => (process.env.URL || "").replace(/\/$/, "");
const env = (k) => (globalThis.Netlify && globalThis.Netlify.env.get(k)) || process.env[k] || "";
const DEFAULT_CLIENTS = [
  ["lemondaddy", "Lemon Daddy"], ["bigjoe", "Big Joe"], ["lawfellas", "Law Fellas"],
  ["ladylegal", "Lady Legal"], ["justicelegal", "Justice Legal"], ["reservejet", "Reserve Jets"],
  ["dawn", "Dawn"], ["instride", "InStride Surfaces"],
];
const FORMATS = ["Reel", "Carousel", "Post", "Story", "TikTok"];
const DELIVERABLES = ["contentplan", "scripts", "shoot", "designs", "report"];
const DELIVERABLE_STATUS = ["not_started", "in_progress", "awaiting_approval", "scheduled", "delivered"];
const VIDEO_STATUS = ["to_shoot", "to_edit", "in_production", "delivered"];
const PACE = ["ahead", "on_track", "at_risk", "behind"];
const DAY = 864e5;

const rid = (n = 9) => {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => abc[b % 32]).join("");
};
const sameSecret = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || !b || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
};
const isoDay = (d) => new Date(d).toISOString().slice(0, 10);
const monday = (dateStr) => {
  const d = new Date((dateStr || isoDay(Date.now())) + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return isoDay(d);
};
const addDays = (dateStr, n) => { const d = new Date(dateStr + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
const blankTracker = () => ({ pace: "on_track", perWeek: 2, months: {}, weeks: [], metricool: {}, next: [], updates: [] });
class UserError extends Error {}
const need = (cond, msg) => { if (!cond) throw new UserError(msg); };

// ---------- storage ----------
function db() {
  const store = getStore({ name: "boca-ops", consistency: "strong" });
  const read = async (k, f) => (await store.get(k, { type: "json" })) ?? f;
  return {
    async clients() {
      let c = await read("clients", null);
      if (!c) { c = DEFAULT_CLIENTS.map(([id, name]) => ({ id, name, token: rid(10) })); await store.setJSON("clients", c); }
      return c;
    },
    items: () => read("items", []),
    tracker: () => read("tracker", {}),
    save: (k, v) => store.setJSON(k, v),
  };
}

// ---------- views ----------
const link = (c) => `${SITE_URL()}/p/${c.token}`;
const inHistory = (it) => it.status === "approved" && (it.notion || Date.now() - (it.approvedAt || 0) > 7 * DAY);
const stage = (it) => (inHistory(it) ? "history" : it.status);
const STAGE_TEXT = { internal: "Internal review", client: "Waiting on client", changes: "Needs changes", approved: "Approved", history: "History" };
const postSummary = (it, clients) => ({
  post_id: it.id, client: (clients.find((c) => c.id === it.client) || {}).name || it.client, client_id: it.client,
  title: it.title, format: it.format, publish_date: it.date || null, stage: stage(it), stage_label: STAGE_TEXT[stage(it)],
  version: it.v || 1, changes_requested_by: it.status === "changes" ? it.by : undefined,
});
const postFull = (it, clients) => ({
  ...postSummary(it, clients), links: it.links && it.links.length ? it.links : [it.link].filter(Boolean), caption: it.cap || "",
  added_to_notion: !!it.notion, approved_at: it.approvedAt ? new Date(it.approvedAt).toISOString() : null,
  history: (it.log || []).map((l) => ({ event: l.t, at: new Date(l.at).toISOString(), note: l.text, version: l.v })),
});
const findClient = (clients, ref) => {
  need(ref, "client_id is required. Use list_clients to see the ids.");
  const r = String(ref).toLowerCase().trim();
  const c = clients.find((x) => x.id === ref) || clients.find((x) => x.name.toLowerCase() === r);
  need(c, `No client "${ref}". Use list_clients to see the ids.`);
  return c;
};

// ---------- tools ----------
const S = (props, required = []) => ({ type: "object", properties: props, required, additionalProperties: false });
const str = (description, extra = {}) => ({ type: "string", description, ...extra });

const TOOLS = [
  {
    name: "overview", title: "Overview",
    description: "Snapshot of everything: posts per stage for each client, posts waiting on the team, change requests, and late tracker videos. Start here.",
    inputSchema: S({}), annotations: { readOnlyHint: true },
    async run(_, d) {
      const [clients, items, tracker] = await Promise.all([d.clients(), d.items(), d.tracker()]);
      const thisWeek = monday();
      return {
        today: isoDay(Date.now()),
        clients: clients.map((c) => {
          const mine = items.filter((i) => i.client === c.id);
          const count = (s) => mine.filter((i) => stage(i) === s).length;
          const t = tracker[c.id] || blankTracker();
          const late = (t.weeks || []).filter((w) => w.start < thisWeek).flatMap((w) => w.videos.filter((v) => v.status !== "delivered")).length;
          return { client_id: c.id, name: c.name, internal_review: count("internal"), waiting_on_client: count("client"), needs_changes: count("changes"), approved: count("approved"), history: count("history"), tracker_status: t.pace, late_videos: late };
        }),
        needs_changes: items.filter((i) => i.status === "changes").map((i) => ({ ...postSummary(i, clients), note: ((i.log || []).filter((l) => l.t.startsWith("chg")).slice(-1)[0] || {}).text })),
      };
    },
  },
  {
    name: "list_clients", title: "List clients",
    description: "All clients with their id and the private client link (the page where the client sees and approves their posts).",
    inputSchema: S({}), annotations: { readOnlyHint: true },
    async run(_, d) { return (await d.clients()).map((c) => ({ client_id: c.id, name: c.name, client_link: link(c) })); },
  },
  {
    name: "create_client", title: "Create client",
    description: "Add a new client. Returns the client id and their private link.",
    inputSchema: S({ name: str("Client name, e.g. Big Joe") }, ["name"]),
    async run(a, d) {
      const clients = await d.clients(); const name = String(a.name || "").trim(); need(name, "name is required");
      need(!clients.some((c) => c.name.toLowerCase() === name.toLowerCase()), `There is already a client called ${name}.`);
      const c = { id: name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 20) + "-" + rid(4), name, token: rid(10) };
      clients.push(c); await d.save("clients", clients);
      const tracker = await d.tracker(); tracker[c.id] = blankTracker(); await d.save("tracker", tracker);
      return { client_id: c.id, name: c.name, client_link: link(c) };
    },
  },
  {
    name: "rename_client", title: "Rename client", description: "Change a client's name. Their link stays the same.",
    inputSchema: S({ client_id: str("Client id or exact name"), name: str("New name") }, ["client_id", "name"]),
    async run(a, d) {
      const clients = await d.clients(); const c = findClient(clients, a.client_id); const name = String(a.name || "").trim(); need(name, "name is required");
      c.name = name; await d.save("clients", clients); return { client_id: c.id, name: c.name };
    },
  },
  {
    name: "delete_client", title: "Delete client",
    description: "Permanently delete a client with all their posts and tracker data. Their link stops working. Only do this when the user clearly asked; set confirm to true.",
    inputSchema: S({ client_id: str("Client id or exact name"), confirm: { type: "boolean", description: "Must be true" } }, ["client_id", "confirm"]),
    annotations: { destructiveHint: true },
    async run(a, d) {
      need(a.confirm === true, "Set confirm to true to delete.");
      const [clients, items, tracker] = await Promise.all([d.clients(), d.items(), d.tracker()]);
      const c = findClient(clients, a.client_id); const removed = items.filter((i) => i.client === c.id).length;
      delete tracker[c.id];
      await Promise.all([d.save("clients", clients.filter((x) => x.id !== c.id)), d.save("items", items.filter((i) => i.client !== c.id)), d.save("tracker", tracker)]);
      return { deleted: c.name, posts_removed: removed };
    },
  },
  {
    name: "list_posts", title: "List posts",
    description: "List posts in Approvals. Filter by client and/or stage: internal (internal review), client (waiting on client), changes (needs changes), approved, history, or all.",
    inputSchema: S({ client_id: str("Client id or exact name (optional)"), stage: str("Stage filter", { enum: ["internal", "client", "changes", "approved", "history", "all"] }) }),
    annotations: { readOnlyHint: true },
    async run(a, d) {
      const [clients, items] = await Promise.all([d.clients(), d.items()]);
      const c = a.client_id ? findClient(clients, a.client_id) : null; const s = a.stage || "all";
      return items.filter((i) => (!c || i.client === c.id) && (s === "all" || stage(i) === s))
        .sort((x, y) => (x.date || "").localeCompare(y.date || "")).map((i) => postSummary(i, clients));
    },
  },
  {
    name: "get_post", title: "Get post", description: "Full details of one post: links, caption, stage and its whole history with every note.",
    inputSchema: S({ post_id: str("Post id") }, ["post_id"]), annotations: { readOnlyHint: true },
    async run(a, d) {
      const [clients, items] = await Promise.all([d.clients(), d.items()]); const it = items.find((i) => i.id === a.post_id);
      need(it, "No post with that id. Use list_posts."); return postFull(it, clients);
    },
  },
  {
    name: "create_post", title: "Create post",
    description: "Add a post for approval. links: Google Drive (file links), Canva or YouTube; for a carousel give one link per slide. It goes to internal review unless send_to_client is true.",
    inputSchema: S({
      client_id: str("Client id or exact name"), title: str("Post title"), format: str("Format", { enum: FORMATS }),
      links: { type: "array", items: { type: "string" }, description: "One or more links", minItems: 1 },
      caption: str("Caption (optional)"), publish_date: str("Publish date YYYY-MM-DD (optional)"),
      send_to_client: { type: "boolean", description: "Skip internal review and send straight to the client" },
    }, ["client_id", "title", "format", "links"]),
    async run(a, d) {
      const [clients, items] = await Promise.all([d.clients(), d.items()]); const c = findClient(clients, a.client_id);
      need(FORMATS.includes(a.format), "format must be one of " + FORMATS.join(", "));
      const links = (a.links || []).map((l) => String(l).trim()).filter(Boolean); need(links.length, "At least one link is required.");
      const now = Date.now();
      const it = { id: rid(7), client: c.id, title: String(a.title).trim(), format: a.format, date: a.publish_date || "", link: links[0], links, cap: a.caption || "", status: a.send_to_client ? "client" : "internal", v: 1, log: [{ t: "created", at: now }], rev: 1 };
      if (a.send_to_client) { it.seen = 1; it.log.push({ t: "sent", at: now }); }
      items.push(it); await d.save("items", items);
      return { ...postFull(it, clients), client_link: link(c) };
    },
  },
  {
    name: "edit_post", title: "Edit post", description: "Change a post's title, format, links, caption or publish date. Only the fields you send change.",
    inputSchema: S({ post_id: str("Post id"), title: str("New title"), format: str("Format", { enum: FORMATS }), links: { type: "array", items: { type: "string" } }, caption: str("New caption"), publish_date: str("YYYY-MM-DD") }, ["post_id"]),
    async run(a, d) {
      const [clients, items] = await Promise.all([d.clients(), d.items()]); const it = items.find((i) => i.id === a.post_id); need(it, "No post with that id.");
      if (a.title != null) it.title = String(a.title).trim();
      if (a.format != null) { need(FORMATS.includes(a.format), "Bad format"); it.format = a.format; }
      if (a.links != null) { const l = a.links.map((x) => String(x).trim()).filter(Boolean); need(l.length, "links can't be empty"); it.links = l; it.link = l[0]; }
      if (a.caption != null) it.cap = a.caption;
      if (a.publish_date != null) it.date = a.publish_date;
      it.rev = (it.rev || 0) + 1; await d.save("items", items); return postFull(it, clients);
    },
  },
  {
    name: "post_action", title: "Move a post through approval",
    description: [
      "Do an approval step on a post:",
      "approve_internally: internal review → sent to the client.",
      "request_changes: team asks for changes (note required; the client never sees team notes).",
      "client_requests_changes: record changes the client asked for outside the portal, e.g. on WhatsApp (note required).",
      "mark_approved_for_client: the client approved outside the portal.",
      "new_version: after changes, upload a new version (optional new_links); goes back to internal review.",
      "mark_added_to_notion / unmark_added_to_notion: approved posts go to History once on Notion.",
      "move_back_to_approved: take a post out of History.",
    ].join(" "),
    inputSchema: S({
      post_id: str("Post id"),
      action: str("Step", { enum: ["approve_internally", "request_changes", "client_requests_changes", "mark_approved_for_client", "new_version", "mark_added_to_notion", "unmark_added_to_notion", "move_back_to_approved"] }),
      note: str("Note for change requests"), new_links: { type: "array", items: { type: "string" }, description: "For new_version" },
    }, ["post_id", "action"]),
    async run(a, d) {
      const [clients, items] = await Promise.all([d.clients(), d.items()]); const it = items.find((i) => i.id === a.post_id); need(it, "No post with that id.");
      const now = Date.now(); const log = (t, extra) => (it.log = it.log || []).push({ t, at: now, ...extra });
      const note = String(a.note || "").trim();
      switch (a.action) {
        case "approve_internally": need(it.status === "internal", `Post is in "${STAGE_TEXT[stage(it)]}", not internal review.`); it.status = "client"; it.seen = 1; log("ok_internal"); break;
        case "request_changes": need(note, "note is required"); need(it.status === "internal" || it.status === "client", "Only posts in internal review or with the client."); it.status = "changes"; it.by = "internal"; log("chg_internal", { text: note }); break;
        case "client_requests_changes": need(note, "note is required"); need(it.status === "client", "Post isn't with the client."); it.status = "changes"; it.by = "client"; log("chg_client", { text: note }); break;
        case "mark_approved_for_client": need(it.status === "client", "Post isn't with the client."); it.status = "approved"; it.approvedAt = now; log("ok_behalf"); break;
        case "new_version": {
          need(it.status === "changes", "Only posts that need changes.");
          const l = (a.new_links || []).map((x) => String(x).trim()).filter(Boolean); if (l.length) { it.links = l; it.link = l[0]; }
          it.v = (it.v || 1) + 1; it.status = "internal"; log("version", { v: it.v }); break;
        }
        case "mark_added_to_notion": need(it.status === "approved", "Only approved posts."); it.notion = 1; log("notion"); break;
        case "unmark_added_to_notion": it.notion = 0; break;
        case "move_back_to_approved": need(it.status === "approved", "Only approved posts."); it.notion = 0; it.approvedAt = now; break;
        default: throw new UserError("Unknown action");
      }
      it.rev = (it.rev || 0) + 1; await d.save("items", items); return postFull(it, clients);
    },
  },
  {
    name: "delete_post", title: "Delete post", description: "Permanently delete a post. Only when the user clearly asked; set confirm to true.",
    inputSchema: S({ post_id: str("Post id"), confirm: { type: "boolean", description: "Must be true" } }, ["post_id", "confirm"]), annotations: { destructiveHint: true },
    async run(a, d) {
      need(a.confirm === true, "Set confirm to true to delete."); const items = await d.items(); const it = items.find((i) => i.id === a.post_id); need(it, "No post with that id.");
      await d.save("items", items.filter((i) => i.id !== a.post_id)); return { deleted: it.title };
    },
  },
  {
    name: "get_tracker", title: "Get client tracker",
    description: "A client's tracker for one month: status (pace), videos per week, deliverables (content plan, scripts, shoot, designs, report), video weeks with each video, Metricool scheduling, next-week to-dos and updates.",
    inputSchema: S({ client_id: str("Client id or exact name"), month: str("YYYY-MM (default: current month)") }, ["client_id"]), annotations: { readOnlyHint: true },
    async run(a, d) {
      const [clients, tracker] = await Promise.all([d.clients(), d.tracker()]); const c = findClient(clients, a.client_id);
      const t = tracker[c.id] || blankTracker(); const m = a.month || isoDay(Date.now()).slice(0, 7);
      const weekMonth = (w) => addDays(w.start, 3).slice(0, 7);
      return {
        client: c.name, client_id: c.id, month: m, status: t.pace, videos_per_week: t.perWeek,
        deliverables: Object.fromEntries(DELIVERABLES.map((k) => [k, (t.months[m] || {})[k] || { status: "not_started", note: "" }])),
        video_weeks: (t.weeks || []).filter((w) => weekMonth(w) === m).map((w) => ({ week_start: w.start, due: w.due, videos: w.videos.map((v) => ({ video_id: v.id, title: v.title, status: v.status })) })),
        metricool: { this_week: { week_start: monday(), scheduled: !!t.metricool[monday()] }, next_week: { week_start: addDays(monday(), 7), scheduled: !!t.metricool[addDays(monday(), 7)] } },
        next_week_todos: (t.next || []).map((n) => ({ todo_id: n.id, text: n.text, done: !!n.done })),
        updates: (t.updates || []).slice().sort((x, y) => y.date.localeCompare(x.date)),
      };
    },
  },
  {
    name: "update_tracker", title: "Update client tracker",
    description: [
      "Change a client's tracker. Send only what should change; several changes can go in one call.",
      `status: ${PACE.join("/")}. deliverable: {month YYYY-MM, key ${DELIVERABLES.join("/")}, status ${DELIVERABLE_STATUS.join("/")}, note}.`,
      `add_video_week: {week_start YYYY-MM-DD (any day; snaps to Monday), videos: number}. set_video: {week_start, video_id (omit to add a new video), title, status ${VIDEO_STATUS.join("/")}, remove}.`,
      "metricool: {week_start, scheduled}. add_todo / complete_todo (todo_id) / reopen_todo / remove_todo. add_update: text for the updates feed.",
    ].join(" "),
    inputSchema: S({
      client_id: str("Client id or exact name"),
      status: str("Client status", { enum: PACE }), videos_per_week: { type: "integer", minimum: 0, maximum: 10 },
      deliverable: S({ month: str("YYYY-MM"), key: str("Deliverable", { enum: DELIVERABLES }), status: str("Status", { enum: DELIVERABLE_STATUS }), note: str("Note") }, ["month", "key"]),
      add_video_week: S({ week_start: str("YYYY-MM-DD"), videos: { type: "integer", minimum: 0, maximum: 10 } }, ["week_start"]),
      set_video: S({ week_start: str("YYYY-MM-DD"), video_id: str("Video id; omit to add"), title: str("Title"), status: str("Status", { enum: VIDEO_STATUS }), remove: { type: "boolean" } }, ["week_start"]),
      metricool: S({ week_start: str("YYYY-MM-DD"), scheduled: { type: "boolean" } }, ["week_start", "scheduled"]),
      add_todo: str("New next-week to-do"), complete_todo: str("todo_id to mark done"), reopen_todo: str("todo_id to mark not done"), remove_todo: str("todo_id to remove"),
      add_update: str("Update text for the client's updates feed"),
    }, ["client_id"]),
    async run(a, d) {
      const [clients, tracker] = await Promise.all([d.clients(), d.tracker()]); const c = findClient(clients, a.client_id);
      const t = (tracker[c.id] = tracker[c.id] || blankTracker()); const done = [];
      if (a.status) { need(PACE.includes(a.status), "Bad status"); t.pace = a.status; done.push("status"); }
      if (a.videos_per_week != null) { t.perWeek = a.videos_per_week; done.push("videos per week"); }
      if (a.deliverable) {
        const { month, key, status, note } = a.deliverable; need(/^\d{4}-\d{2}$/.test(month), "month must be YYYY-MM"); need(DELIVERABLES.includes(key), "Bad deliverable");
        const mo = (t.months[month] = t.months[month] || {}); const cur = mo[key] || { status: "not_started", note: "" };
        if (status) { need(DELIVERABLE_STATUS.includes(status), "Bad deliverable status"); cur.status = status; }
        if (note != null) cur.note = note; mo[key] = cur; done.push(`${key} ${month}`);
      }
      if (a.add_video_week) {
        const start = monday(a.add_video_week.week_start); need(!t.weeks.some((w) => w.start === start), `Week of ${start} already exists.`);
        const n = a.add_video_week.videos ?? (t.perWeek || 1);
        t.weeks.push({ start, due: addDays(start, -3), videos: Array.from({ length: n }, () => ({ id: rid(7), title: "", status: "to_shoot" })) });
        done.push(`week of ${start}`);
      }
      if (a.set_video) {
        const start = monday(a.set_video.week_start); const w = t.weeks.find((x) => x.start === start); need(w, `No video week starting ${start}. Use add_video_week first.`);
        const sv = a.set_video;
        if (!sv.video_id) { w.videos.push({ id: rid(7), title: sv.title || "", status: sv.status || "to_shoot" }); done.push("video added"); }
        else {
          const v = w.videos.find((x) => x.id === sv.video_id); need(v, "No video with that id in that week.");
          if (sv.remove) { w.videos = w.videos.filter((x) => x.id !== sv.video_id); done.push("video removed"); }
          else { if (sv.title != null) v.title = sv.title; if (sv.status) { need(VIDEO_STATUS.includes(sv.status), "Bad video status"); v.status = sv.status; } done.push("video updated"); }
        }
      }
      if (a.metricool) { const wk = monday(a.metricool.week_start); t.metricool[wk] = a.metricool.scheduled ? 1 : 0; done.push(`Metricool week of ${wk}`); }
      if (a.add_todo) { t.next.push({ id: rid(7), text: String(a.add_todo), done: 0 }); done.push("to-do added"); }
      const todo = (id) => { const n = t.next.find((x) => x.id === id); need(n, "No to-do with that id."); return n; };
      if (a.complete_todo) { todo(a.complete_todo).done = 1; done.push("to-do done"); }
      if (a.reopen_todo) { todo(a.reopen_todo).done = 0; done.push("to-do reopened"); }
      if (a.remove_todo) { todo(a.remove_todo); t.next = t.next.filter((x) => x.id !== a.remove_todo); done.push("to-do removed"); }
      if (a.add_update) { t.updates.push({ id: rid(7), date: isoDay(Date.now()), text: String(a.add_update) }); done.push("update added"); }
      need(done.length, "Nothing to change.");
      await d.save("tracker", tracker);
      return { client: c.name, changed: done };
    },
  },
];

// ---------- MCP (JSON-RPC over HTTP) ----------
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const rpc = (id, result) => ({ jsonrpc: "2.0", id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
const reply = (body, status = 200) => new Response(body == null ? null : JSON.stringify(body), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" },
});

async function handle(msg, d) {
  const { id, method, params } = msg || {};
  if (method === "initialize") {
    const v = VERSIONS.includes(params && params.protocolVersion) ? params.protocolVersion : VERSIONS[0];
    return rpc(id, {
      protocolVersion: v, capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "boca-socials-operations", title: "Boca Socials Operations", version: "1.0.0" },
      instructions: "Boca Socials Operations: content approvals (internal review → client → approved → history), private client links, and a client tracker. Call overview first. Ask before deleting anything.",
    });
  }
  if (method === "ping") return rpc(id, {});
  if (method === "tools/list") return rpc(id, { tools: TOOLS.map(({ run, ...t }) => t) });
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === (params && params.name));
    if (!tool) return rpcErr(id, -32602, "Unknown tool");
    try {
      const out = await tool.run((params && params.arguments) || {}, d);
      return rpc(id, { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: Array.isArray(out) ? { results: out } : out });
    } catch (e) {
      const text = e instanceof UserError ? e.message : "Something went wrong on the server. Try again.";
      if (!(e instanceof UserError)) console.error(e);
      return rpc(id, { content: [{ type: "text", text }], isError: true });
    }
  }
  if (id === undefined || id === null) return null; // notifications need no answer
  return rpcErr(id, -32601, "Method not found");
}

export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, GET, OPTIONS", "access-control-allow-headers": "*" } });
  const key = env("MCP_KEY");
  if (!key) return reply({ error: "MCP_KEY is not set in Netlify" }, 503);
  const url = new URL(req.url);
  const given = url.searchParams.get("key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!sameSecret(given, key)) return reply({ error: "unauthorized" }, 401);
  if (req.method !== "POST") return reply({ error: "Use POST" }, 405);
  let body; try { body = await req.json(); } catch { return reply(rpcErr(null, -32700, "Parse error"), 400); }
  const d = db();
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(m, d)))).filter(Boolean);
    return out.length ? reply(out) : new Response(null, { status: 202 });
  }
  const out = await handle(body, d);
  return out ? reply(out) : new Response(null, { status: 202 });
};
