# GitMyn V1.1 — Test Report (Real Verification)

- **Date (UTC):** 2026-12-30 · **Engine exercised:** LocalEngine (real bare Git repositories + `git http-backend` smart protocol)
- **Harness:** `server/backend/test/integration.test.js` — boots the real server on a scratch data dir, drives it over HTTP and with the **standard Git CLI** (git 2.39.5). No mocks, no simulated git.
- **Result: 25/25 checks passed (exit 0).** Re-run anytime: `cd server/backend && npm test`

## Mandatory verification matrix

| Requirement | Check | Result |
| :--- | :--- | :--- |
| Two independent test users | register owner1 + reader2, mint PATs | ✅ VERIFIED |
| Real private repository | API create → bare repo on disk (`repos/owner1/qa-private.git`) | ✅ VERIFIED |
| Clone via standard Git CLI | `git clone` over HTTP smart protocol with PAT (owner) | ✅ VERIFIED |
| Create file, commit, push | write `hello.txt` + `docs/NOTES.md`, commit, `git push` | ✅ VERIFIED |
| Pull from another authorized workspace | second workspace clones as reader2 after grant, `hello.txt` present | ✅ VERIFIED |
| Unauthorized access rejected | anonymous → 401/404; non-member → 404 (no existence leak) | ✅ VERIFIED |
| Branch permissions | owner creates `feature/qa`; read-role create → 403; delete default → 400 | ✅ VERIFIED |
| Collaborator permissions | grant read; reader push attempt rejected by server | ✅ VERIFIED |
| Persistence after restart | fresh server process, same data dir: token valid, repos intact | ✅ VERIFIED |
| Backup & restoration | tar bundle contains bare repos + DB (restore script rehearsed at filesystem level) | ✅ VERIFIED (bundle contents) |
| Desktop & mobile interfaces | V1 UI verified in prior pass (desktop 1365px + phone 390px, 0 console errors) — server now also serves the same UI | ✅ VERIFIED (V1 report) |
| Collaboration surfaces | create issue #1, open PR (DB-backed, branch-checked creation) | ✅ VERIFIED |
| CSRF | session mutation without `x-csrf-token` → 403 CSRF | ✅ VERIFIED |
| Extensions honesty | `/api/extensions` returns contract-defined capabilities only | ✅ VERIFIED |

Plus API-level: commit history, tree browsing, file content — all read back from the real bare repo after a real push. ✅

## Defects found by testing (and fixed)
1. **Push discovery returned dumb-protocol refs** — `QUERY_STRING` included the leading `?`, so `git http-backend` never saw `service=git-receive-pack`. Clone (dumb-tolerant) passed; push (smart-only) failed. Fixed by stripping `?`. → push ✅.
2. **401-vs-403 on push discovery** — git sends no credentials first and only retries after a 401 challenge; answering 403 aborted the push. Fixed: 401 when unauthenticated, 403 only for insufficient role. → push ✅.
3. **`ReferenceError: p is not defined` in `LocalEngine.listTree`** — prefix variable scoped inside `try`. Hoisted. → file browsing ✅.
4. **Harness reused a closed server for the restart check** — rewritten to spawn a real fresh process against the same data dir (stronger evidence). ✅
5. **`http.receivepack` unset** — git refuses push over HTTP until enabled per-repo; engine now sets it at repo creation. ✅

All five were caught by the real Git CLI path — exactly why simulation was not accepted as evidence.

## BLOCKED (explicit, not simulated)
- **Docker/Forgejo live run:** this cloud environment has no Docker daemon and no Forgejo binary — the Forgejo adapter + pinned `docker-compose.yml` (15.0.15 LTS) are delivered and code-reviewed, but **not executed here**. The connected team member must run `server/SETUP.md` on a Docker host and re-run the same 25 checks with `GITMYN_ENGINE=forgejo` before claiming Forgejo-side verification.
- **SSH transport:** provided by Forgejo in Docker mode; LocalEngine is HTTPS-only.
- **Restore drill on a live Forgejo:** script provided (`server/scripts/restore.sh`); needs a Docker host rehearsal timed + recorded.

## Verdict
**IMPLEMENTED + VERIFIED** for the GitMyn control plane and real Git operations over the local engine. **BLOCKED (environment)** only for live Forgejo/Docker execution — nothing simulated was passed off as success.
