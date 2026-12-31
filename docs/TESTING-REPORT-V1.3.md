# GitMyn V1.3 — Test Report (Real Verification)

- **Date (UTC):** 2026-12-30 · Node 24, git 2.39.5 · Command: `cd server/backend && npm test`
- **Totals: 89/89 PASS** — V1.1 suite 25/25, V1.2 suite 41/41, V1.3 suite 23/23 (all exit 0).

## V1.3 attack/verification matrix (real Git CLI against the pre-receive hook)

| Attack / behaviour | Result |
| :--- | :--- |
| Direct push to protected `main` by owner | ✅ REJECTED (`direct pushes to protected branch 'main' are denied`) |
| Legitimate feature-branch push | ✅ allowed |
| Commit containing synthetic `ghp_…` token | ✅ REJECTED (credential pattern) |
| Multi-commit push, sensitive `bad.pem` in 2nd commit | ✅ whole push REJECTED |
| Clean content after removal | ✅ pushes fine |
| Force push (amended commit, `--force`) | ✅ REJECTED (`force push … denied by repository policy`) |
| Protected branch deletion (`push origin :main`) | ✅ REJECTED by hook |
| Unapproved merge (protection: 1 approval) | ✅ 403 PROTECTION |
| Approved merge via server bypass token | ✅ merged; content on main |
| Writer push before revocation / after revocation | ✅ works / ✅ denied |
| Oversized file (2 MB vs 1 MB quota) | ✅ REJECTED by hook quota |
| Hook installed 0555 + policy file present | ✅ |
| Security dashboard (protection/quota/alerts + dep findings: unpinned, non-registry, install-script) | ✅ |
| Organization security policy | ✅ |
| Backup integrity manifest (SHA-256/file) | ✅ |
| Backup → fresh-instance restore (security state intact) | ✅ |
| Desktop + mobile UI | ✅ verified in V1.2 pass; UI untouched in V1.3 (no preview regression risk introduced — re-verify on publish) |

## Intentional behaviour change + harness updates
V1.3 protects the default branch at the hook level, so the V1.1/V1.2 harnesses now land their seed commits via feature-branch + PR merge (the secure flow the product is designed around). All 66 original checks pass under this flow; no check was weakened — push/merge paths are exercised more strictly than before.

## Defects found & fixed by testing
1. **Policy file 0444 broke server updates (EACCES)** — root cause of first-run protection/quota failures. Fixed: policy is server-owned 0600 (push users never have FS access to the bare repo). → all hook checks green.
2. **Quota scan covered whole tree** — pre-existing large files would retro-block unrelated pushes. Fixed: changed-files-only check.

## BLOCKED (explicit)
- **Live Forgejo:** no Docker in this environment. Adapter policy parity (`setPolicy` via branch_protections API), content-aware diff handling, and collaborator sync are implemented + code-reviewed. Re-run all three suites with `GITMYN_ENGINE=forgejo` on a Docker host + Forgejo pre-receive mirror before claiming Forgejo-side verification.
- **HTTPS termination** itself is deployer/reverse-proxy territory; startup validation + Secure-cookie behaviour implemented.

## Verdict
**IMPLEMENTED + VERIFIED** for all V1.3 critical gates on LocalEngine. **BLOCKED** only for live Forgejo evidence. **SIMULATED: nothing.**
