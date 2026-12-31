# GitMyn — Development Instructions

## Current state (V1 foundation, 2026-12-30)
- Working prototype app in `public/` (`index.html`, `styles.css`, `app.js`, `seed.js`), served by `src/worker.ts` (see `wrangler.jsonc`).
- Control plane is real over a local demo store (`localStorage`, seeded Myn workspace). **Git transport is SIMULATED** — see `docs/V1-ARCHITECTURE.md`.
- Run locally: `npm run dev` after `npm i -D wrangler`, or open the Freecode preview for this workspace.
- Recommended isolated branch: `freecode/v1-foundation-20261230` (create via a connected agent; this cloud workspace has no GitHub access). Never push directly to `main`; no production deploy without CEO approval.

## Next slice (server phase)
Engine comparison done: **Forgejo recommended** (see `docs/ENGINE-COMPARISON-FORGEJO-VS-GITEA.md`, Proposed pending CEO approval). Self-host Forgejo in Docker behind the same UI: bare repos on disk, SSH keys + scoped PATs (hashed at rest), secret-scanning pre-receive hook, HMAC webhooks to DeMyn/ReMyn, encrypted backups to Drive, restore drill. Setup: `server/SETUP.md`. UI test evidence: `docs/TESTING-REPORT-V1.md`.
