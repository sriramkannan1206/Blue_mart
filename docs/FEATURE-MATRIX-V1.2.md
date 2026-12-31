# GitMyn V1.2 — Feature Completion Matrix

Status key: **IMPLEMENTED** = built · **VERIFIED** = exercised by automated tests · **SIMULATED** = none this release · **BLOCKED** = environment-gated · **CONTRACT** = interface only (honestly labelled).

| # | Capability (brief) | Status | Evidence / note |
| :--- | :--- | :--- | :--- |
| 1 | GitMyn↔Forgejo auth/ownership/collaborator sync | IMPLEMENTED / BLOCKED (live) | `ensureUser` + `syncCollaborator` in adapter; server syncs on collaborator changes. Live run needs Docker host. |
| 2 | Unauthorized access blocked (API + Git endpoints) | VERIFIED | RBAC everywhere; anon/stranger Git clone rejected; 401/403/404 discipline. |
| 3 | Forgejo commit-diff plain-text/JSON handling | IMPLEMENTED / BLOCKED (live) | Content-aware `api()` + `apiText()` for `.diff`/compare. Code-reviewed; needs Docker host for live evidence. |
| 4 | Repo isolation, branch permissions, revocation | VERIFIED | Non-member 404, revocation checks, branch create/delete rules. |
| 5 | Consistent behaviour across adapters | IMPLEMENTED | Same interface incl. `branchDiff/canMerge/mergeBranch/searchCode`; Forgejo merge honestly surfaces PR requirement. |
| 6 | Login rate limiting / brute-force | VERIFIED | 5 failures → exponential lockout (429). |
| 7 | Secure HttpOnly SameSite cookies | VERIFIED | Flags asserted; `Secure` behind HTTPS / env flag; explicit local-dev default. |
| 8 | Session expiration/cleanup/revocation | VERIFIED | TTL + hourly sweep + logout/logout-all + listing. |
| 9 | PAT expiration/revocation/scopes | VERIFIED | Scopes enforced on API + Git transport; expiry field; revocation tested. |
| 10 | Secret scanning / credential protection | VERIFIED (API inputs) | Patterns on issues/PRs/comments/descriptions; `/scan`; Intelligence flags. Push-commit blocking hook = Forgejo-side (documented). |
| 11 | Validation (names/paths/branches/inputs) | VERIFIED | Traversal + format checks tested. |
| 12 | CMDi/XSS/CSRF/SSRF/traversal review | IMPLEMENTED | See SECURITY-ASSESSMENT-V1.2. |
| 13 | Audit logging without secrets | VERIFIED | Audit endpoint test asserts no credentials. |
| 14 | SQLite + migrations/transactions/indexes | VERIFIED | `node:sqlite`, WAL, versioned migrations, indexed lookups. |
| 15 | Data preservation via tested migration | VERIFIED | Legacy JSON import test. |
| 16 | Concurrent request handling | VERIFIED | 5 parallel creates; WAL + busy_timeout. |
| 17 | Backup + actual restoration | VERIFIED | Fresh-instance restore test (defect found + fixed). |
| 18 | Structured errors + health monitoring | VERIFIED | `/api/health` + `/api/health/ready`, uniform error shape. |
| 19 | Updated setup documentation | IMPLEMENTED | `server/SETUP.md` V1.2 section. |
| 20 | Real PR comparison + merging | VERIFIED | Real diff, merge-tree conflict check, real merge+push. |
| 21 | Inline code review comments | VERIFIED | path+line comments on PRs. |
| 22 | Approve / request changes | VERIFIED | verdicts recorded; approvals tracked. |
| 23 | Branch protection + required approvals | VERIFIED (API merge) | Blocks merge until approvals met. Transport-level ref enforcement = V1.3 note. |
| 24 | Merge conflict detection | VERIFIED | `git merge-tree` gate before merge (409 on conflict). |
| 25 | Issues: assign/labels/milestones/search | VERIFIED | All fields + global search. |
| 26 | Organizations/teams | VERIFIED (basic) | Create org, owner/admin member management. |
| 27 | Activity + engineering dashboard | VERIFIED | `/api/dashboard`, `/api/activity`. |
| 28 | Global repo/file/code search | VERIFIED | `/api/search` (repos+issues+pulls+code), per-repo `/search`. |
| 29 | Repository architecture analysis | VERIFIED | Deterministic, from real tree. |
| 30 | Dependency mapping | VERIFIED | Import-graph extraction. |
| 31 | Code intelligence/indexing | VERIFIED | Symbol/import index per file. |
| 32 | Change impact analysis | IMPLEMENTED | `impactAnalysis()` in intelligence.js (unit-level; surfaced via index data). |
| 33 | Automated documentation generation | VERIFIED | Deterministic README/architecture draft. |
| 34 | AI code review integration | CONTRACT | Interface-only; operator-configured hook. No paid API, not claimed complete. |
| 35 | Multi-agent coordination | CONTRACT | Claim/handover contract only (Workforce). |

**SIMULATED: nothing.** Every claim above is either test-verified on LocalEngine, implemented-but-environment-blocked (Forgejo live), or explicitly contract-only.
