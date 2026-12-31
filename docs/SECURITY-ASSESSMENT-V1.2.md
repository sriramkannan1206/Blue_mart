# GitMyn V1.2 — Security Assessment (Security Hardening)

- **Date (UTC):** 2026-12-30 · **Scope:** `server/backend/` (auth, sessions, PATs, RBAC, engines, transport, Intelligence)
- **Evidence:** integration suite (25/25) + V1.2 suite (41/41) — see `docs/TESTING-REPORT-V1.2.md`. Items below say VERIFIED only where a test exercised them.

## Priority 1 — Critical fixes
| Fix | Implementation | Evidence |
| :--- | :--- | :--- |
| Forgejo diff handling | `api()` is content-aware (JSON vs text); `.diff`/compare use `apiText()` with `Accept: text/plain` — plain text returned verbatim, JSON not stringified | code review + unit shape (live Forgejo BLOCKED, no Docker here) |
| Auth/ownership/collaborator sync (Forgejo) | `ForgejoEngine.ensureUser()` + `syncCollaborator()`; server calls sync on collaborator add/remove in Forgejo mode; GitMyn DB remains source of truth, Forgejo adapter isolated | code review; live sync BLOCKED pending Docker host |
| Unauthorized access (API + Git endpoints) | RBAC on every route; Git transport: anonymous → 401 challenge, authenticated-insufficient → 403, non-member → no access; private repos 404 to non-members | VERIFIED (anon clone rejected, stranger clone rejected, read-only push rejected) |
| Repository isolation / revocation | Member removal → immediate 404 + Git denial; PAT revocation → 401; session logout → 401 | VERIFIED (collaborator revocation, PAT revocation, session revocation checks) |
| Engine parity | Both engines implement: create/delete repo, branches, tree, file, commits, commitDiff, branchDiff, canMerge, mergeBranch, searchCode, defaultBranch | interface review; LocalEngine VERIFIED, Forgejo code-reviewed |

## Priority 2 — Security hardening
| Control | Implementation | Evidence |
| :--- | :--- | :--- |
| Login rate limiting / brute-force | Per (identifier+IP): ≥5 failures → exponential lockout (60s doubling, cap 15min); success clears | VERIFIED (429 lockout) |
| Cookies | `HttpOnly; SameSite=Lax`; `Secure` when `GITMYN_SECURE_COOKIE=1` or behind HTTPS (`x-forwarded-proto`); explicit local-dev default off | VERIFIED (header assertions) |
| Session expiration/cleanup/revocation | Absolute TTL (`GITMYN_SESSION_TTL_MS`, default 7d), hourly cleanup sweep, logout + logout-all revocation, session listing | VERIFIED (logout revocation) |
| PAT expiration/revocation/scopes | Scopes `repo`, `repo:read`, `repo:write`, `read`, `write`, `*`; optional `expiresInDays`; revocation soft-delete; scoped tokens narrowed on API + Git transport | VERIFIED (scope denial, revocation) |
| Secret scanning | Deterministic patterns (private keys, AWS, GitHub/GitMyn tokens, Slack, JWT, generic assignments, Bearer) on issues/PRs/comments/descriptions + `/scan` endpoint + Intelligence index flagging | VERIFIED (issue blocked, scan endpoint) |
| Input validation | Repo names (no trailing `.git`, no `..`), branch refs (`check-ref-format`-style), file paths (no `..`/absolute/backslash), refs, titles, length caps | VERIFIED (traversal rejections) |
| Injection review | `execFile` arg arrays only (no shell); XSS: JSON APIs + `nosniff`/frame headers, text cleaned, UI textContent-based rendering unchanged; CSRF double-submit unchanged; SSRF: Forgejo base URL is operator env only, user input never becomes a URL host; path traversal: resolve-under-base asserts in engine + static server | code review + VERIFIED traversal checks |
| Audit logging | Append-only audit table; secrets stripped (`password`/`token`/`plain` keys dropped); login failures, token create/revoke, merges, collaborator changes logged | VERIFIED (audit endpoint contains no credentials) |

## Known limitations (honest)
1. Push-level branch protection on the raw Git transport needs pack/ref parsing — enforced at API merge level in V1.2; transport-level ref enforcement is a V1.3 item (documented in code).
2. Pre-receive secret blocking of *pushed commits* is a Forgejo hook in Docker mode; LocalEngine detects via `/scan` + Intelligence, not yet a blocking hook.
3. Login lockout is per-instance (SQLite) — multi-instance needs shared store.
4. TLS termination remains the deployer's reverse proxy; set `GITMYN_SECURE_COOKIE=1` behind HTTPS.
5. SQLite WAL backup must include `-wal`/`-shm` or stop the server first (scripts + tests updated; graceful SIGTERM checkpoint added).

## Forgejo licence (unchanged from V1.1)
GPL-3.0-or-later; unmodified internal self-hosting at ₹0 triggers no distribution obligations. GitMyn's own code stays a separate work communicating over public APIs. See `docs/SECURITY-ASSESSMENT-V1.1.md`.

## Verdict
Fit for LAN/small-team pilot with the limitations above. Internet exposure still requires TLS + Secure cookies, a shared rate-limit store if scaled, transport-level branch protection, and an independent review.
