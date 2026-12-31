# GitMyn V1.1 — Security Assessment

- **Date (UTC):** 2026-12-30 · **Scope:** `server/backend/` (auth, sessions, RBAC, engine adapters, Git transport). **Method:** code review + automated integration tests (`server/backend/test/integration.test.js`, 25/25 pass).
- **Claim discipline:** items marked VERIFIED were exercised by the test run; others are code-reviewed only. No penetration test has been performed — production claims remain gated (`docs/TESTING.md`).

## Controls implemented
| Control | Implementation | Evidence |
| :--- | :--- | :--- |
| Password storage | scrypt + per-user 16-byte salt, hashed at rest (`db.js`) | code review |
| Sessions | Random 32-byte token, HttpOnly + SameSite=Lax cookie; only SHA-256 hash stored server-side | code review + restart test |
| Personal access tokens | `gm_pat_…` random, only hash stored; shown once; revocable | VERIFIED (mint + use in git clone/push) |
| CSRF | Double-submit `x-csrf-token` required for every session-cookie mutation; PAT/Basic clients exempt (not ambient) | VERIFIED (403 without token) |
| Authorization (RBAC) | owner > admin > write > read enforced per-route; private repos return 404 to non-members (no existence leak) | VERIFIED (anon 401/404, non-member 404, read-role push rejected) |
| Git transport auth | Clone/pull needs read; push needs write; 401 challenge for unauthenticated, 403 for insufficient role | VERIFIED (real Git CLI) |
| Path traversal | Owner/name regex-validated; resolved paths must stay under `repos/`; file paths reject `..`/absolute | code review + engine asserts |
| Command injection | `git` invoked via `execFile` argument arrays only — never a shell string | code review |
| Credential exposure | Engine admin token (`FORGEJO_ADMIN_TOKEN`) read from server env only, never sent to frontend; GitMyn DB stores token hashes, not plaintext; `.gitignore` covers keys/env | code review |
| Input limits | 2 MB body cap, JSON schema-ish validation, name/branch regexes | VERIFIED (validation paths in tests) |
| Audit trail | Control-plane actions + Git pushes appended to `db.audit` (user, action, repo, IP, timestamp) | VERIFIED in code paths; full GitMyn Shield scanning is contract-only (see `extensions.js`) |

## Known limitations (honest)
1. **JSON file DB** — fine for V1.1 small-team; move to PostgreSQL before multi-instance use. Session/token lists grow unbounded (no expiry sweep yet) — add TTL job.
2. **No rate limiting** on login endpoints — add before any internet exposure; keep on LAN until then.
3. **TLS termination** is the deployer's job (reverse proxy) — the Node server speaks HTTP; cookies lack `Secure` until behind HTTPS. Set `Secure` when TLS is on.
4. **Git HTTP only** in LocalEngine (no SSH transport) — SSH is provided by Forgejo in the Docker deployment.
5. **No secret-scanning pre-receive hook yet** — contract defined (GitMyn Shield), not implemented. Do not push secrets regardless of engine.
6. **Single-process** server — no clustering; acceptable at ₹0/small-team scale.

## Forgejo licence & distribution review
- Forgejo is **GPL-3.0-or-later** (since the v9 series): free to use, copy, and modify, including commercially, at ₹0.
- **Internal self-hosting** (Myn's use) triggers **no distribution obligations**: no source disclosure, no licence fees. Obligations arise only if Myn distributes a modified Forgejo binary/image outside the company — then corresponding source must be offered under GPLv3.
- Practical rules for GitMyn: (1) run the **unmodified** pinned `15.0.15` image; (2) GitMyn's own code (UI + control plane) is a separate work communicating via public APIs — keep it that way (no linking into Forgejo); (3) if Myn ever forks Forgejo, publish the fork's source under GPLv3 and take legal advice first. This is an engineering summary, not legal advice.
- GitMyn's own licence: MIT (repo `LICENSE` — see V1 docs).

## Verdict
V1.1 security posture is **fit for LAN/small-team pilot** with the limitations above. Internet exposure requires: TLS + Secure cookies, login rate limiting, session expiry sweep, secret-scan hook, and an independent review — all tracked as pre-cutover gates.
