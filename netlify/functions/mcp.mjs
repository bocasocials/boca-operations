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
const FORMATS = ["Reel", "TikTok", "Story", "YouTube Short", "Post", "Carousel"];
const kindOf = (it) => it.kind || (/Reel|Story|TikTok|Short/.test(it.format || "") ? "video" : "design");
const defaultKind = (format) => (/Reel|TikTok|Short/.test(format) ? "video" : format === "Story" ? "video" : "design");
const DELIVERABLES = ["contentplan", "scripts", "shoot", "designs", "report"];
const DELIVERABLE_STATUS = ["not_started", "in_progress", "waiting_internal", "awaiting_approval", "scheduled", "delivered"]; // awaiting_approval = waiting client approval
const VIDEO_STATUS = ["to_shoot", "to_edit", "in_production", "waiting_internal", "waiting_client", "delivered"];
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
const weekMonth = (w) => addDays(w.start, 3).slice(0, 7);
const weekLate = (w, today = isoDay(Date.now())) => (w.due ? w.due < today : w.start < monday());
const blankTracker = () => ({ pace: "on_track", perWeek: 2, months: {}, weeks: [], metricool: {}, sched: [], next: [], updates: [] });
// Metricool schedule weeks: [{id, start, end, done}]. Older data kept them in "metricool" keyed by Monday.
const sched = (t) => {
  if (!Array.isArray(t.sched)) t.sched = Object.entries(t.metricool || {}).map(([s, v]) => ({ id: rid(7), start: s, end: addDays(s, 6), done: v ? 1 : 0 }));
  return t.sched;
};
const schedAt = (t, day) => sched(t).find((e) => e.start <= day && day <= e.end);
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
  title: it.title, type: kindOf(it), format: it.format, publish_date: it.date || null, stage: stage(it), stage_label: STAGE_TEXT[stage(it)],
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
          const late = (t.weeks || []).filter((w) => weekLate(w)).flatMap((w) => w.videos.filter((v) => v.status !== "delivered")).length;
          const byType = (k) => mine.filter((i) => kindOf(i) === k && !inHistory(i) && i.status !== "approved").length;
          return { client_id: c.id, name: c.name, open_videos: byType("video"), open_designs: byType("design"), internal_review: count("internal"), waiting_on_client: count("client"), needs_changes: count("changes"), approved: count("approved"), history: count("history"), tracker_status: t.pace, late_videos: late };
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
    description: "List posts in Approvals. Videos and designs are separate: filter by type (video or design), client and/or stage: internal (internal review), client (waiting on client), changes (needs changes), approved, history, or all.",
    inputSchema: S({ client_id: str("Client id or exact name (optional)"), type: str("video or design (optional)", { enum: ["video", "design"] }), stage: str("Stage filter", { enum: ["internal", "client", "changes", "approved", "history", "all"] }) }),
    annotations: { readOnlyHint: true },
    async run(a, d) {
      const [clients, items] = await Promise.all([d.clients(), d.items()]);
      const c = a.client_id ? findClient(clients, a.client_id) : null; const s = a.stage || "all";
      return items.filter((i) => (!c || i.client === c.id) && (!a.type || kindOf(i) === a.type) && (s === "all" || stage(i) === s))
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
    description: "Add a post for approval. type: video (Reel, TikTok, Story, YouTube Short) or design (Post, Carousel, Story). links: Google Drive file links, Canva or YouTube; for a carousel give one link per slide. It goes to internal review unless send_to_client is true.",
    inputSchema: S({
      client_id: str("Client id or exact name"), title: str("Post title"), type: str("video or design (default from format)", { enum: ["video", "design"] }), format: str("Format", { enum: FORMATS }),
      links: { type: "array", items: { type: "string" }, description: "One or more links", minItems: 1 },
      caption: str("Caption (optional)"), publish_date: str("Publish date YYYY-MM-DD (optional)"),
      send_to_client: { type: "boolean", description: "Skip internal review and send straight to the client" },
    }, ["client_id", "title", "format", "links"]),
    async run(a, d) {
      const [clients, items] = await Promise.all([d.clients(), d.items()]); const c = findClient(clients, a.client_id);
      need(FORMATS.includes(a.format), "format must be one of " + FORMATS.join(", "));
      const links = (a.links || []).map((l) => String(l).trim()).filter(Boolean); need(links.length, "At least one link is required.");
      const now = Date.now();
      const it = { id: rid(7), client: c.id, title: String(a.title).trim(), kind: a.type || defaultKind(a.format), format: a.format, date: a.publish_date || "", link: links[0], links, cap: a.caption || "", status: a.send_to_client ? "client" : "internal", v: 1, log: [{ t: "created", at: now }], rev: 1 };
      if (a.send_to_client) { it.seen = 1; it.log.push({ t: "sent", at: now }); }
      items.push(it); await d.save("items", items);
      return { ...postFull(it, clients), client_link: link(c) };
    },
  },
  {
    name: "edit_post", title: "Edit post", description: "Change a post's title, format, links, caption or publish date. Only the fields you send change.",
    inputSchema: S({ post_id: str("Post id"), title: str("New title"), type: str("video or design", { enum: ["video", "design"] }), format: str("Format", { enum: FORMATS }), links: { type: "array", items: { type: "string" } }, caption: str("New caption"), publish_date: str("YYYY-MM-DD") }, ["post_id"]),
    async run(a, d) {
      const [clients, items] = await Promise.all([d.clients(), d.items()]); const it = items.find((i) => i.id === a.post_id); need(it, "No post with that id.");
      if (a.title != null) it.title = String(a.title).trim();
      if (a.type) it.kind = a.type;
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
    name: "tracker_overview", title: "Tracker overview (all clients)",
    description: "Client Tracker for every client in one month: status, videos per week, each deliverable's status and note, videos delivered vs planned, late videos, and Metricool this week and next week.",
    inputSchema: S({ month: str("YYYY-MM (default: current month)") }), annotations: { readOnlyHint: true },
    async run(a, d) {
      const [clients, tracker] = await Promise.all([d.clients(), d.tracker()]); const m = a.month || isoDay(Date.now()).slice(0, 7);
      const thisWeek = monday(), nextWeek = addDays(thisWeek, 7);
      return {
        month: m, this_week: thisWeek,
        clients: clients.map((c) => {
          const t = tracker[c.id] || blankTracker(); const vids = (t.weeks || []).filter((w) => weekMonth(w) === m).flatMap((w) => w.videos);
          return {
            client_id: c.id, name: c.name, status: t.pace, videos_per_week: t.perWeek,
            deliverables: Object.fromEntries(DELIVERABLES.map((k) => [k, (t.months[m] || {})[k] || { status: "not_started", note: "" }])),
            videos_delivered: vids.filter((v) => v.status === "delivered").length, videos_planned: vids.length,
            late_videos: (t.weeks || []).filter((w) => weekLate(w)).flatMap((w) => w.videos.filter((v) => v.status !== "delivered").map((v) => ({ week_start: w.start, video_id: v.id, title: v.title, status: v.status }))),
            metricool_this_week: !!(schedAt(t, isoDay(Date.now())) || {}).done, metricool_next_week: !!(schedAt(t, addDays(isoDay(Date.now()), 7)) || {}).done,
            open_todos: (t.next || []).filter((n) => !n.done).length,
          };
        }),
      };
    },
  },
  {
    name: "videos_overview", title: "Video delivery overview",
    description: "Video delivery for every client (or one), week by week, like the Videos page of the Client Tracker: for each publish week, videos delivered vs planned, the real delivery date and a state (done, late, due_soon, later). Also lists every late video and what is due in the next 2 weeks.",
    inputSchema: S({ client_id: str("Client id or exact name (optional)"), weeks_back: { type: "integer", minimum: 0, maximum: 26, description: "Default 2" }, weeks_ahead: { type: "integer", minimum: 0, maximum: 26, description: "Default 3" } }),
    annotations: { readOnlyHint: true },
    async run(a, d) {
      const [clients, tracker] = await Promise.all([d.clients(), d.tracker()]);
      const list = a.client_id ? [findClient(clients, a.client_id)] : clients;
      const today = isoDay(Date.now()), in7 = addDays(today, 7), in14 = addDays(today, 14), thisWeek = monday();
      const from = addDays(thisWeek, -7 * (a.weeks_back ?? 2)), to = addDays(thisWeek, 7 * (a.weeks_ahead ?? 3));
      const state = (w) => {
        const n = w.videos.length, dn = w.videos.filter((v) => v.status === "delivered").length;
        if (!n) return "empty"; if (dn === n) return "done"; if (weekLate(w)) return "late";
        if ((w.due && w.due <= in7) || (!w.due && w.start <= thisWeek)) return "due_soon"; return "later";
      };
      const open = (c, w) => w.videos.filter((v) => v.status !== "delivered").map((v) => ({ client: c.name, client_id: c.id, week_start: w.start, delivery_date: w.due || null, video_id: v.id, title: v.title, status: v.status }));
      const late = [], upcoming = [];
      const rows = list.map((c) => {
        const t = tracker[c.id] || blankTracker();
        for (const w of t.weeks || []) {
          if (weekLate(w)) late.push(...open(c, w));
          else if (w.due ? w.due <= in14 : w.start <= addDays(thisWeek, 14)) upcoming.push(...open(c, w));
        }
        return {
          client: c.name, client_id: c.id, videos_per_week: t.perWeek,
          weeks: (t.weeks || []).filter((w) => w.start >= from && w.start <= to).sort((x, y) => x.start.localeCompare(y.start))
            .map((w) => ({ week_start: w.start, delivery_date: w.due || null, delivered: w.videos.filter((v) => v.status === "delivered").length, planned: w.videos.length, state: state(w), videos: w.videos.map((v) => ({ video_id: v.id, title: v.title, status: v.status })) })),
        };
      });
      upcoming.sort((x, y) => (x.delivery_date || x.week_start).localeCompare(y.delivery_date || y.week_start));
      return { today, this_week: thisWeek, clients: rows, late, due_next_2_weeks: upcoming };
    },
  },
  {
    name: "get_tracker", title: "Get client tracker",
    description: "One client's full tracker: status, videos per week, deliverables for the month, every video week (publish week, real delivery date, ids and each video), Metricool for every week on record, next-week to-dos and all updates (with ids). Use the ids with update_tracker.",
    inputSchema: S({ client_id: str("Client id or exact name"), month: str("YYYY-MM for deliverables and video weeks (default: current month). Use \"all\" for every month.") }, ["client_id"]), annotations: { readOnlyHint: true },
    async run(a, d) {
      const [clients, tracker] = await Promise.all([d.clients(), d.tracker()]); const c = findClient(clients, a.client_id);
      const t = tracker[c.id] || blankTracker(); const m = a.month || isoDay(Date.now()).slice(0, 7); const all = m === "all";
      const months = all ? Object.keys(t.months || {}).sort() : [m];
      return {
        client: c.name, client_id: c.id, month: m, status: t.pace, videos_per_week: t.perWeek,
        deliverables: Object.fromEntries(months.map((mm) => [mm, Object.fromEntries(DELIVERABLES.map((k) => [k, (t.months[mm] || {})[k] || { status: "not_started", note: "" }]))])),
        video_weeks: (t.weeks || []).filter((w) => all || weekMonth(w) === m).sort((x, y) => x.start.localeCompare(y.start))
          .map((w) => ({ week_start: w.start, delivery_date: w.due || null, videos: w.videos.map((v) => ({ video_id: v.id, title: v.title, status: v.status })) })),
        metricool_weeks: sched(t).slice().sort((x, y) => x.start.localeCompare(y.start)).map((e) => ({ schedule_id: e.id, start: e.start, end: e.end, scheduled: !!e.done, this_week: e.start <= isoDay(Date.now()) && isoDay(Date.now()) <= e.end })),
        next_week_todos: (t.next || []).map((n) => ({ todo_id: n.id, text: n.text, done: !!n.done })),
        updates: (t.updates || []).slice().sort((x, y) => y.date.localeCompare(x.date)).map((u) => ({ update_id: u.id, date: u.date, text: u.text })),
      };
    },
  },
  {
    name: "update_tracker", title: "Update client tracker",
    description: [
      "Change anything in one client's Client Tracker. Send only what should change; many changes can go in one call (lists are fine).",
      `status: ${PACE.join("/")}. videos_per_week.`,
      `deliverables: list of {month YYYY-MM, key ${DELIVERABLES.join("/")}, status ${DELIVERABLE_STATUS.join("/")}, note}.`,
      "Video weeks are grouped by publish week (week_start). Their delivery_date is separate: the real date the videos must be delivered, taken from the task list; never assume it from the publish week. add_video_weeks: list of {week_start YYYY-MM-DD (snaps to Monday), videos (count), delivery_date YYYY-MM-DD (optional), titles (list)}. edit_video_weeks: list of {week_start, delivery_date (empty string clears it)}. remove_video_weeks: list of week_start. A video counts as late once its delivery_date has passed.",
      `videos: list of {week_start, video_id (omit to add a new one), title, status ${VIDEO_STATUS.join("/")}, remove}.`,
      "metricool: list of {schedule_id (omit to add a new week), week_start YYYY-MM-DD, week_end YYYY-MM-DD (default start + 6 days), scheduled, remove}. An item without schedule_id but with the same week_start as an existing week updates that week.",
      "todos: list of {todo_id (omit to add), text, done, remove}.",
      "updates: list of {update_id (omit to add), text, date YYYY-MM-DD (default today), remove}.",
      "Status meanings: waiting_internal = waiting internal (Boca team) approval; waiting_client and awaiting_approval = waiting client approval.",
      "Use get_tracker first to get ids.",
    ].join(" "),
    inputSchema: S({
      client_id: str("Client id or exact name"),
      status: str("Client status", { enum: PACE }), videos_per_week: { type: "integer", minimum: 0, maximum: 10 },
      deliverables: { type: "array", items: S({ month: str("YYYY-MM"), key: str("Deliverable", { enum: DELIVERABLES }), status: str("Status", { enum: DELIVERABLE_STATUS }), note: str("Note") }, ["month", "key"]) },
      add_video_weeks: { type: "array", items: S({ week_start: str("YYYY-MM-DD"), videos: { type: "integer", minimum: 0, maximum: 10 }, delivery_date: str("Real delivery date YYYY-MM-DD"), titles: { type: "array", items: { type: "string" } } }, ["week_start"]) },
      edit_video_weeks: { type: "array", items: S({ week_start: str("Publish week YYYY-MM-DD"), delivery_date: str("Real delivery date YYYY-MM-DD, or empty to clear") }, ["week_start", "delivery_date"]) },
      remove_video_weeks: { type: "array", items: { type: "string" } },
      videos: { type: "array", items: S({ week_start: str("YYYY-MM-DD"), video_id: str("Video id; omit to add"), title: str("Title"), status: str("Status", { enum: VIDEO_STATUS }), remove: { type: "boolean" } }, ["week_start"]) },
      metricool: { type: "array", items: S({ schedule_id: str("Metricool week id; omit to add"), week_start: str("YYYY-MM-DD"), week_end: str("YYYY-MM-DD"), scheduled: { type: "boolean" }, remove: { type: "boolean" } }) },
      todos: { type: "array", items: S({ todo_id: str("To-do id; omit to add"), text: str("Text"), done: { type: "boolean" }, remove: { type: "boolean" } }) },
      updates: { type: "array", items: S({ update_id: str("Update id; omit to add"), text: str("Text"), date: str("YYYY-MM-DD"), remove: { type: "boolean" } }) },
    }, ["client_id"]),
    async run(a, d) {
      const [clients, tracker] = await Promise.all([d.clients(), d.tracker()]); const c = findClient(clients, a.client_id);
      const t = (tracker[c.id] = tracker[c.id] || blankTracker()); const done = [];
      const date = (v, what) => { need(/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")), `${what} must be YYYY-MM-DD`); return v; };
      const week = (ws) => { const start = monday(date(ws, "week_start")); const w = t.weeks.find((x) => x.start === start); need(w, `No video week starting ${start}. Add it first.`); return w; };
      if (a.status) { need(PACE.includes(a.status), "Bad status"); t.pace = a.status; done.push("status → " + a.status); }
      if (a.videos_per_week != null) { t.perWeek = a.videos_per_week; done.push("videos per week → " + a.videos_per_week); }
      for (const x of a.deliverables || []) {
        need(/^\d{4}-\d{2}$/.test(x.month || ""), "month must be YYYY-MM"); need(DELIVERABLES.includes(x.key), "Bad deliverable " + x.key);
        const mo = (t.months[x.month] = t.months[x.month] || {}); const cur = mo[x.key] || { status: "not_started", note: "" };
        if (x.status) { need(DELIVERABLE_STATUS.includes(x.status), "Bad deliverable status " + x.status); cur.status = x.status; }
        if (x.note != null) cur.note = x.note; mo[x.key] = cur; done.push(`${x.key} ${x.month}`);
      }
      for (const x of a.add_video_weeks || []) {
        const start = monday(date(x.week_start, "week_start")); need(!t.weeks.some((w) => w.start === start), `Week of ${start} already exists.`);
        const titles = x.titles || []; const n = Math.max(x.videos ?? (t.perWeek || 1), titles.length);
        t.weeks.push({ start, due: x.delivery_date ? date(x.delivery_date, "delivery_date") : "", videos: Array.from({ length: n }, (_, i) => ({ id: rid(7), title: titles[i] || "", status: "to_shoot" })) });
        done.push(`week of ${start} added`);
      }
      for (const x of a.edit_video_weeks || []) { const w = week(x.week_start); w.due = x.delivery_date ? date(x.delivery_date, "delivery_date") : ""; done.push(w.due ? `week of ${w.start}: delivery ${w.due}` : `week of ${w.start}: delivery date cleared`); }
      for (const ws of a.remove_video_weeks || []) { const w = week(ws); t.weeks = t.weeks.filter((y) => y !== w); done.push(`week of ${w.start} removed`); }
      for (const x of a.videos || []) {
        const w = week(x.week_start);
        if (!x.video_id) { if (x.status) need(VIDEO_STATUS.includes(x.status), "Bad video status"); w.videos.push({ id: rid(7), title: x.title || "", status: x.status || "to_shoot" }); done.push("video added"); continue; }
        const v = w.videos.find((y) => y.id === x.video_id); need(v, `No video ${x.video_id} in week of ${w.start}.`);
        if (x.remove) { w.videos = w.videos.filter((y) => y !== v); done.push("video removed"); continue; }
        if (x.title != null) v.title = x.title;
        if (x.status) { need(VIDEO_STATUS.includes(x.status), "Bad video status"); v.status = x.status; }
        done.push(`video "${v.title || v.id}" updated`);
      }
      for (const x of a.metricool || []) {
        const list = sched(t);
        let e = x.schedule_id ? list.find((y) => y.id === x.schedule_id) : x.week_start ? list.find((y) => y.start === x.week_start) : null;
        need(e || !x.schedule_id, `No Metricool week ${x.schedule_id}.`);
        if (e && x.remove) { t.sched = list.filter((y) => y !== e); done.push(`Metricool week of ${e.start} removed`); continue; }
        if (!e) { const start = date(x.week_start, "week_start"); e = { id: rid(7), start, end: addDays(start, 6), done: 0 }; list.push(e); }
        if (x.week_start) e.start = date(x.week_start, "week_start");
        if (x.week_end) e.end = date(x.week_end, "week_end");
        need(e.end >= e.start, "week_end can't be before week_start");
        if (x.scheduled != null) e.done = x.scheduled ? 1 : 0;
        done.push(`Metricool ${e.start} – ${e.end}: ${e.done ? "scheduled" : "to schedule"}`);
      }
      for (const x of a.todos || []) {
        if (!x.todo_id) { need(String(x.text || "").trim(), "text is required to add a to-do"); t.next.push({ id: rid(7), text: String(x.text).trim(), done: x.done ? 1 : 0 }); done.push("to-do added"); continue; }
        const n = t.next.find((y) => y.id === x.todo_id); need(n, `No to-do ${x.todo_id}.`);
        if (x.remove) { t.next = t.next.filter((y) => y !== n); done.push("to-do removed"); continue; }
        if (x.text != null) n.text = String(x.text); if (x.done != null) n.done = x.done ? 1 : 0; done.push("to-do updated");
      }
      for (const x of a.updates || []) {
        if (!x.update_id) { need(String(x.text || "").trim(), "text is required to add an update"); t.updates.push({ id: rid(7), date: x.date ? date(x.date, "date") : isoDay(Date.now()), text: String(x.text).trim() }); done.push("update added"); continue; }
        const u = t.updates.find((y) => y.id === x.update_id); need(u, `No update ${x.update_id}.`);
        if (x.remove) { t.updates = t.updates.filter((y) => y !== u); done.push("update removed"); continue; }
        if (x.text != null) u.text = String(x.text); if (x.date) u.date = date(x.date, "date"); done.push("update edited");
      }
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
      instructions: "Boca Socials Operations: content approvals, kept separate for videos and designs (internal review → client → approved → history), private client links, and a client tracker. Call overview first. Ask before deleting anything.",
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
