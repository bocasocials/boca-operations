# Boca Socials Operations — notes for Claude

## What this is
Internal tool for the Boca Socials agency: content approvals (internal review → client → approved → history), a client tracker, and a per-client portal. Clients: Lemon Daddy, Big Joe, Law Fellas, Lady Legal, Justice Legal, Reserve Jets, Dawn, InStride Surfaces.

## Stack
- Front end: one `index.html` (HTML + CSS + JS in one file).
- Data: Netlify Blobs (store `boca-ops`: `clients`, `items`, `tracker`) behind one function, `netlify/functions/api.mjs`, called at `/.netlify/functions/api`. No Firebase.
- Team access: one shared password in the Netlify env var `TEAM_PASSWORD` (sent as `x-team-key`, kept in the browser after first entry). No per-person logins.
- Clients: `/p/<token>` opens only their posts; they can only approve or request changes on posts sent to them. Internal notes (`chg_internal`) are never sent to clients.
- Posts store links only (Google Drive / Canva / YouTube) and preview them in iframes; nothing is uploaded.
- ChatGPT / AI connector: `netlify/functions/mcp.mjs` (MCP over HTTP, JSON responses) at `/.netlify/functions/mcp?key=<MCP_KEY>`. Same data and rules as the panel (tools: overview, clients, posts + approval steps, tracker, videos_overview). Keep its tools in sync when the panel gains features.
- Hosting: Netlify deploys `main` automatically (`netlify.toml`, publish dir `.`).
- Local check: `npm install`, `node tools/test-api.mjs` and `node tools/test-mcp.mjs` (function tests); `TEAM_PASSWORD=test node tools/dev-server.mjs` (full site + connector on :8888).

## Conventions
- UI text is English (clients are US-based). Talk to the user in Portuguese, plain language, no jargon.
- Visual identity: black background, lime `#e6ff00` for main actions and "done", orange = waiting, red = changes/late. Headings Archivo 900 uppercase, body Inter.
- Keep it simple and uncluttered: the user explicitly prefers fewer elements on screen.
- Work on a branch, open a PR, merge to `main`. Commit messages describe the change in plain words.
- No access to Netlify or Firebase dashboards: after each change, ask the user to test and send screenshots or error messages.
- Never commit secrets (service-account keys, tokens). Firebase web config is public and fine to commit.
