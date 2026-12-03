// Boca Socials Operations data API.
// Everything is stored in Netlify Blobs (store "boca-ops"):
//   clients  -> [{id, name, token}]
//   items    -> [approval posts]
//   tracker  -> {clientId: trackerData}
// The team uses the TEAM_PASSWORD env var (sent as the x-team-key header).
// Clients only reach their own posts through their private token.
import { getStore } from "@netlify/blobs";

const DEFAULT_CLIENTS = [
  ["lemondaddy", "Lemon Daddy"], ["bigjoe", "Big Joe"], ["lawfellas", "Law Fellas"],
  ["ladylegal", "Lady Legal"], ["justicelegal", "Justice Legal"], ["reservejet", "Reserve Jets"],
  ["dawn", "Dawn"], ["instride", "InStride Surfaces"],
];
// Log entries a client is allowed to see (internal change notes stay private).
const CLIENT_LOG = new Set(["created", "sent", "ok_internal", "ok_client", "ok_behalf", "chg_client", "version"]);

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const token = () => {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => abc[b % 32]).join("");
};

const sameSecret = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

const teamPassword = () =>
  (globalThis.Netlify && globalThis.Netlify.env.get("TEAM_PASSWORD")) || process.env.TEAM_PASSWORD || "";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ error: "bad_request" }, 400); }

  const store = getStore({ name: "boca-ops", consistency: "strong" });
  const read = async (key, fallback) => (await store.get(key, { type: "json" })) ?? fallback;
  const write = (key, value) => store.setJSON(key, value);
  const op = body && body.op;

  // ---------- client portal (token only) ----------
  if (op === "portal" || op === "clientAction") {
    const clients = await read("clients", []);
    const client = clients.find((c) => c.token && c.token === body.token);
    if (!client) return json({ error: "not_found" }, 404);
    const items = await read("items", []);

    if (op === "clientAction") {
      const it = items.find((i) => i.id === body.id && i.client === client.id);
      if (!it || it.status !== "client") return json({ error: "already_changed" }, 409);
      const now = Date.now();
      it.log = it.log || [];
      if (body.action === "approve") {
        it.status = "approved"; it.approvedAt = now; it.log.push({ t: "ok_client", at: now });
      } else if (body.action === "changes") {
        const text = String(body.text || "").trim().slice(0, 4000);
        if (!text) return json({ error: "empty" }, 400);
        it.status = "changes"; it.by = "client"; it.log.push({ t: "chg_client", at: now, text });
      } else return json({ error: "bad_request" }, 400);
      it.rev = (it.rev || 0) + 1;
      await write("items", items);
    }

    const mine = items
      .filter((i) => i.client === client.id && i.seen)
      .map((i) => ({ ...i, notion: undefined, log: (i.log || []).filter((l) => CLIENT_LOG.has(l.t)) }));
    return json({ client: { id: client.id, name: client.name }, items: mine });
  }

  // ---------- team (password) ----------
  const pass = teamPassword();
  if (!pass) return json({ error: "setup" }, 503);
  if (!sameSecret(req.headers.get("x-team-key") || "", pass)) return json({ error: "auth" }, 401);

  if (op === "load") {
    let clients = await read("clients", null);
    if (!clients) {
      clients = DEFAULT_CLIENTS.map(([id, name]) => ({ id, name, token: token() }));
      await write("clients", clients);
    }
    return json({ clients, items: await read("items", []), tracker: await read("tracker", {}) });
  }

  if (op === "upsertItem") {
    const item = body.item;
    if (!item || typeof item.id !== "string") return json({ error: "bad_request" }, 400);
    const items = await read("items", []);
    const idx = items.findIndex((i) => i.id === item.id);
    if (idx >= 0 && (items[idx].rev || 0) !== (item.rev || 0)) return json({ error: "conflict", item: items[idx] }, 409);
    const saved = { ...item, rev: (item.rev || 0) + 1 };
    if (idx >= 0) items[idx] = saved; else items.push(saved);
    await write("items", items);
    return json({ item: saved });
  }

  if (op === "deleteItem") {
    const items = await read("items", []);
    await write("items", items.filter((i) => i.id !== body.id));
    return json({ ok: true });
  }

  if (op === "upsertClient") {
    const c = body.client;
    if (!c || typeof c.id !== "string" || !String(c.name || "").trim()) return json({ error: "bad_request" }, 400);
    const clients = await read("clients", []);
    const existing = clients.find((x) => x.id === c.id);
    let saved;
    if (existing) { existing.name = String(c.name).trim(); saved = existing; }
    else { saved = { id: c.id, name: String(c.name).trim(), token: token() }; clients.push(saved); }
    await write("clients", clients);
    return json({ client: saved });
  }

  if (op === "deleteClient") {
    const id = body.id;
    const [clients, items, tracker] = await Promise.all([read("clients", []), read("items", []), read("tracker", {})]);
    delete tracker[id];
    await Promise.all([
      write("clients", clients.filter((c) => c.id !== id)),
      write("items", items.filter((i) => i.client !== id)),
      write("tracker", tracker),
    ]);
    return json({ ok: true });
  }

  if (op === "saveTracker") {
    if (typeof body.clientId !== "string" || !body.data || typeof body.data !== "object") return json({ error: "bad_request" }, 400);
    const tracker = await read("tracker", {});
    tracker[body.clientId] = body.data;
    await write("tracker", tracker);
    return json({ ok: true });
  }

  return json({ error: "unknown_op" }, 400);
};
