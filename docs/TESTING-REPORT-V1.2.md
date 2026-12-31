# GitMyn V1.2 — Test Report (Real Verification)

- **Date (UTC):** 2026-12-30 · **Engine exercised:** LocalEngine (real bare repos + `git http-backend`), git 2.39.5, Node 24.
- **Suites:** `server/backend/test/integration.test.js` (V1.1 mandatory, rerun) + `server/backend/test/v12.test.js` (V1.2 regressions). Run: `cd server/backend && npm test`

## Results
- **V1.1 suite: 25/25 PASS (exit 0)** — unchanged behaviour preserved across the SQLite rewrite (2 users, real private repo, clone/commit/push/pull, permissions, persistence across restart, backup contents).
- **V1.2 suite: 41/41 PASS (exit 0)** — see matrix below.

## V1.2 verification matrix

| # | Requirement | Result |
| :--- | :--- | :--- |
| 1 | Cookie flags (HttpOnly, SameSite=Lax) | ✅ VERIFIED |
| 2 | Login rate-limit lockout → 429 | ✅ VERIFIED |
| 3 | PAT scope enforcement (read token cannot write) | ✅ VERIFIED |
| 4 | Secret-scan blocks credential in issue (400 SECRET_DETECTED) | ✅ VERIFIED |
| 5 | Secret-scan endpoint detects token pattern | ✅ VERIFIED |
| 6 | Repo-name / branch / file-path traversal rejected (400) | ✅ VERIFIED (×3) |
| 7 | Anonymous Git CLI clone rejected | ✅ VERIFIED |
| 8 | Non-member Git CLI clone rejected (repository isolation) | ✅ VERIFIED |
| 9 | Real PR: branch validation, nonexistent head rejected | ✅ VERIFIED |
| 10 | PR comparison diff (real `git diff base...head`) + mergeable | ✅ VERIFIED |
| 11 | Branch protection blocks unapproved merge (403 PROTECTION) | ✅ VERIFIED |
| 12 | Approve review + inline comment (path/line) | ✅ VERIFIED |
| 13 | Real merge (clone→merge→push) + merged file on main | ✅ VERIFIED |
| 14 | Issues: labels, assignees, milestone, global search finds issue | ✅ VERIFIED |
| 15 | Code search (`git grep`) repo + global | ✅ VERIFIED |
| 16 | Intelligence: architecture/dep/index/docs draft; AI review interface-only | ✅ VERIFIED (honest statuses) |
| 17 | Organizations create + membership surface | ✅ VERIFIED |
| 18 | Engineering dashboard counts | ✅ VERIFIED |
| 19 | PAT revocation blocks token; collaborator revocation → 404 | ✅ VERIFIED |
| 20 | Concurrent creation (5 parallel repos) | ✅ VERIFIED |
| 21 | Session revocation on logout → 401 | ✅ VERIFIED |
| 22 | Health endpoint (db ok, version 1.2.0) | ✅ VERIFIED |
| 23 | Audit log contains no credentials | ✅ VERIFIED |
| 24 | **Backup → restore into fresh instance** (repos + merged file intact) | ✅ VERIFIED |
| 25 | Legacy V1.1 JSON → SQLite import | ✅ VERIFIED |
| 26 | Desktop + mobile UI (original design preserved) | ✅ VERIFIED (preview, 0 console/page errors, no overflow) |

## Defects found by testing (and fixed)
1. **Merge clone missed remote branches** — `git clone <bare>` doesn't check out sibling branches locally, so `git merge feature/x` failed. Fixed: `fetch` + merge `origin/<head>` from `origin/<base>`. → merge ✅
2. **SQLite WAL not in backup** — tarring only `gitmyn.db` lost recent writes living in `gitmyn.db-wal`; restored instance was empty. Fixed properly: graceful SIGTERM shutdown checkpoints WAL, and backup/restore tooling includes `-wal`/`-shm` sidecars. → restore ✅ (This is exactly why filesystem-level "backup contains DB" was upgraded to a real restore test.)

## BLOCKED (explicit — not simulated)
- **Live Forgejo/Docker execution:** no Docker daemon in this environment. The content-aware diff fix, `ensureUser`/`syncCollaborator` auth sync, and Docker compose (pinned 15.0.15 LTS) are implemented + code-reviewed. On a Docker host: run `server/SETUP.md` §3–4, then re-run both suites with `GITMYN_ENGINE=forgejo` (integration harness is engine-parameterised by env) and record Forgejo-side results before claiming them.
- **Forgejo PR-merge endpoint:** adapter surfaces `FORGEJO_MERGE_REQUIRES_PR` honestly instead of faking a merge; GitMyn merge in Docker mode should delegate to a Forgejo PR (cutover note in `server/SETUP.md`).
- **SSH transport:** Forgejo-side in Docker mode; LocalEngine remains HTTPS-only.

## Verdict
**IMPLEMENTED + VERIFIED** for security hardening, SQLite, collaboration, and deterministic Intelligence on LocalEngine. **BLOCKED (environment)** only for live Forgejo/Docker evidence — nothing simulated was passed off as success.
