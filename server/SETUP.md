# GitMyn — Real Git Server Setup (Forgejo)

## V1.3 update (2026-12-30) — READ FIRST
- **Pre-receive hooks (LocalEngine):** every bare repo gets an immutable server-owned `hooks/pre-receive` (0555) + `gitmyn-policy.json` (0600, server-only). Enforces protected-branch, force-push, deletion, secret-scan and quota rules on **every** push before refs move. Direct pushes to `main` are denied — land code via PR merge. Existing repos are backfilled on boot.
- **Tests:** `cd server/backend && npm test` → 89 checks (25 + 41 + 23), all green on LocalEngine.
- **Forgejo parity:** `ForgejoEngine.setPolicy()` mirrors protection via the `branch_protections` API. For push-time secret scanning in Docker mode, install the same deterministic patterns as a Forgejo pre-receive hook / enable Forgejo push protection — live verification still **BLOCKED** until run on a Docker host (re-run all suites with `GITMYN_ENGINE=forgejo`).
- **Production:** set `GITMYN_SECURE_COOKIE=1` behind HTTPS; `GITMYN_REQUIRE_HTTPS=1` refuses insecure startup. Optional `GITMYN_GIT_RATE_LIMIT` (default 60/min/user).

---



## V1.2 update (2026-12-30)
- Backend now requires **Node ≥ 22** (`node:sqlite`). DB file: `server/data/gitmyn.db` (WAL). Legacy V1.1 `gitmyn-db.json` is imported automatically once if the SQLite DB is empty — keep the JSON file until you've verified the import, then archive it.
- Run tests: `cd server/backend && npm test` (25-check V1.1 suite + 41-check V1.2 suite; both green on LocalEngine).
- Cookies: set `GITMYN_SECURE_COOKIE=1` behind HTTPS. Session TTL: `GITMYN_SESSION_TTL_MS`.
- Backups: stop the server first (graceful SIGTERM checkpoints WAL) or include `gitmyn.db-wal`/`-shm` in the tar — `server/scripts/backup.sh` does this. Restore was **verified** in V1.2 on LocalEngine (fresh instance).
- Forgejo mode: the V1.2 adapter handles plain-text `.diff` responses correctly and syncs collaborators (`syncCollaborator`); GitMyn merges in Forgejo mode require a Forgejo PR (adapter surfaces this honestly rather than faking a merge). Live Forgejo verification remains **BLOCKED in the kickoff environment** (no Docker) — re-run both suites with `GITMYN_ENGINE=forgejo` on the Docker host and record results before claiming Forgejo-side verification.
- Pre-cutover still required: transport-level branch protection, push-commit secret hook (Forgejo pre-receive), TLS + Secure cookies if internet-facing.

---



> **Status:** Architecture + setup instructions. **Nothing here has been deployed.** This runs on Myn-owned hardware when the CEO approves the server phase. ₹0: free/open-source software only. No GitHub replacement/cutover until parity, security, and backup audits pass (`docs/TESTING.md`).

## 1. Architecture

```
Developer machine ──git push/pull/clone (SSH :222 / HTTPS)──▶ Forgejo (transport + API)
      ▲                                                              │
      │  GitMyn web UI (this repo's public/) calls Forgejo REST API  │ webhooks (HMAC)
      └──────────────────────────────────────────────────────────────┤
                                                                     ▼
                                        DeMyn build queue · ReMyn status feed · Besie AI (scoped read-only token)
Forgejo bare repos + SQLite ──nightly `git bundle` + DB snapshot──▶ encrypted backup ──▶ Google Drive (Myn-Central/03-Encrypted-Backups, folder 1wrV80BHe-3rxFCay3VQ1wHvzh0aMU-XU)
```

**Engine choice:** Forgejo over Gitea — comparison and rationale in [`docs/ENGINE-COMPARISON-FORGEJO-VS-GITEA.md`](../docs/ENGINE-COMPARISON-FORGEJO-VS-GITEA.md) (Proposed, CEO approval required).

**Key design rule (already built into V1):** the GitMyn UI talks to an engine-agnostic data layer. Swapping the demo store for the Forgejo API touches one module; the original interface is preserved unchanged.

## 2. Prerequisites (₹0)
- One Linux host Myn already owns (office machine / spare server / smallest free-tier VM): Docker + Docker Compose.
- A hostname (LAN name like `git.myn.local` is fine to start; add a TLS reverse proxy — e.g. Caddy — before any internet exposure).
- Google Drive space under the existing AI Pro plan for encrypted backups (already provisioned per `AGENTS.md`).

## 3. Install Forgejo
```bash
cd server/forgejo
docker compose up -d
# First run: open http://<host>:3000 and create the admin account (Sriram K K).
# Registration is disabled in docker-compose.yml (DISABLE_REGISTRATION=true).
```
SSH clone URLs will use port 222 on the host; developers add to `~/.ssh/config`:
```
Host git.myn.local
  Port 222
  IdentityFile ~/.ssh/id_ed25519
```

## 4. GitMyn integration checklist
1. **Orgs/teams mirror Myn roles:** create org `myn`; teams `owners`, `tech-directors`, `developers`, `viewers` mapping to GitMyn's owner/admin/write/read.
2. **Auth:** Forgejo owns accounts; SSH keys + scoped PATs (hashed at rest by Forgejo). GitMyn UI delegates login (or uses the Forgejo API session) — never store passwords in the GitMyn frontend.
3. **API swap:** replace the `localStorage` store in `public/app.js` with calls to Forgejo `/api/v1/repos/...` (list/create, contents, commits, branches). Response shapes already mirror this model (`docs/V1-ARCHITECTURE.md` §3).
4. **Webhooks:** per-repo webhook → DeMyn receiver with HMAC secret; verify signatures in DeMyn before queueing builds. Second webhook (or same endpoint fan-out) → ReMyn status feed.
5. **Besie AI:** scoped read-only PAT (repo read only) — never write tokens.
6. **Branch protection:** protect `main` on every repo (matches the V1 UI rules: default/protected branches cannot be deleted; pushes to `main` only via PR).
7. **Secret scanning:** enable Forgejo's push protection + a pre-receive secret-scan hook; block obvious keys/tokens before they land.

## 5. Backups & restore drill (gate for cutover)
```bash
# Nightly (cron/systemd timer), per repo + DB snapshot:
docker exec gitmyn-forgejo forgejo dump --quiet   # full instance dump (repos + DB + config)
# Then encrypt the dump (age/gpg with a key kept OFF the server, e.g. CEO-held)
# and upload to Drive folder 1wrV80BHe-3rxFCay3VQ1wHvzh0aMU-XU.
```
- **Restore drill (required before cutover):** spin a throwaway container from the latest encrypted dump, verify clone/push/PR, document time-to-restore. No drill = no cutover.

## 6. Cutover gates (from `docs/TESTING.md`)
- [ ] Real clone/push/pull conformance (SSH + HTTPS) with ≥2 users.
- [ ] RBAC isolation tests (private repo invisible to non-members).
- [ ] Webhook HMAC verification passing (DeMyn + ReMyn).
- [ ] Backup-bundle restore drill completed and timed.
- [ ] Secret-scan hook blocks a planted test token.
- [ ] **CEO approval** recorded in Myn Central ADRs before GitHub is retired for any repo.

## 7. Rollback
GitHub remains the active SCM until every gate passes. Forgejo adoption is additive: mirror/pilot one low-risk repo first (`docs/ROADMAP.md` Phase 4). If the pilot fails, delete the container — the GitMyn UI and GitHub workflow are unaffected.
