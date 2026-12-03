# Boca Socials Operations — notes for Claude

## What this is
Internal tool for the Boca Socials agency: content approvals (internal review → client → approved → history), a client tracker, and a per-client portal. Clients: Lemon Daddy, Big Joe, Law Fellas, Lady Legal, Justice Legal, Reserve Jets, Dawn, InStride Surfaces.

## Stack
- Static site today: one `index.html` (HTML + CSS + JS in one file), sample videos in `media/`.
- Hosting: Netlify, deploys `main` automatically (`netlify.toml`, publish dir `.`).
- Planned: Firebase (Auth for the team, Firestore for data, Storage for files). Client portal opened by a secret per-client link.

## Conventions
- UI text is English (clients are US-based). Talk to the user in Portuguese, plain language, no jargon.
- Visual identity: black background, lime `#e6ff00` for main actions and "done", orange = waiting, red = changes/late. Headings Archivo 900 uppercase, body Inter.
- Keep it simple and uncluttered: the user explicitly prefers fewer elements on screen.
- Work on a branch, open a PR, merge to `main`. Commit messages describe the change in plain words.
- No access to Netlify or Firebase dashboards: after each change, ask the user to test and send screenshots or error messages.
- Never commit secrets (service-account keys, tokens). Firebase web config is public and fine to commit.
