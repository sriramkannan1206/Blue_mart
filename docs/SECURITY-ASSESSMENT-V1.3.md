# GitMyn V1.3 — Security Assessment (Final Security Gates)

- **Date (UTC):** 2026-12-30 · **Scope:** pre-receive enforcement, quotas, rate limiting, dep scanning, org policy, backup integrity, HTTPS/startup validation, Forgejo policy parity.
- **Evidence:** 89 automated checks (25 + 41 + 23), real Git CLI attacks against the hook. VERIFIED = exercised.

## Critical gates closed (V1.3)
| Gate | Implementation | Evidence |
| :--- | :--- | :--- |
| Branch protection on direct Git CLI pushes | Server-controlled `pre-receive` hook (installed 0555, server-owned) reads per-repo `gitmyn-policy.json` (0600, server-only writer); direct push to protected branch denied before refs move | VERIFIED — `HEAD -> main` push rejected with hook message |
| Pre-receive/update enforcement | Hook scans every ref update in the push; multi-commit pushes scan **every** commit in range | VERIFIED — secret in 2nd commit rejected whole push |
| Force-push / protected deletion / approval bypass | Non-fast-forward denied (`denyForcePush`), protected deletion denied, merge bypass only via server-minted one-time token (env, sha256 in policy, cleared after use); API protection still requires approvals | VERIFIED (force push, `:main` deletion, unapproved merge 403) |
| Credential/API-key/private-key/sensitive-file scan | 8 deterministic patterns + sensitive filenames (`.env*`, `*.pem/key/p12…`, credentials, id_rsa…) on added lines of every new commit | VERIFIED (`ghp_…` token, `bad.pem` rejected) |
| Reject before refs update | Pre-receive semantics — git guarantees no ref moves on hook exit 1 | VERIFIED by push results |
| Hook tamper-resistance | Hook is an immutable server copy (0555); push users have no shell/filesystem access to bare repo; policy file 0600 server-only; pusher identity is server-derived (`GITMYN_PUSHER` from authenticated session), bypass token never leaves server env | VERIFIED (mode + policy presence); residual: host-level compromise is out of scope |
| Forgejo parity | `ForgejoEngine.setPolicy()` mirrors protection (branch_protections API: required approvals, block force-push/delete); secret scan mirrors via Forgejo push protection + documented pre-receive hook in Docker mode | IMPLEMENTED, live BLOCKED (no Docker here) |
| HTTPS + production startup validation | `GITMYN_SECURE_COOKIE=1` / `x-forwarded-proto` drives `Secure`; `GITMYN_REQUIRE_HTTPS=1` refuses insecure start; production warnings logged | IMPLEMENTED (startup validation code path) |

## Advanced security & reliability
| Item | Status |
| :--- | :--- |
| Dependency vulnerability scanning (free tools) | VERIFIED built-in offline scanner: unpinned/wildcard versions, git/http sources, install scripts, unpinned requirements, go.mod replace. `npm audit` wiring documented as operator option (no paid service, no phone-home by default). |
| Repository security dashboard | VERIFIED (`GET /repos/:o/:n/security`: protection, quota, dep findings, sensitive files, alerts) |
| Security alerts + audit history | VERIFIED (audit-filtered alerts in dashboard; full audit trail retained) |
| Storage quotas + upload limits | VERIFIED (per-file size hook rejection; repo-size quota in policy; 2 MB API body cap retained) |
| Git operation rate limiting | IMPLEMENTED (per-user 60/min default, `GITMYN_GIT_RATE_LIMIT`; in-process — documented single-instance limit) |
| Large-file / exhaustion protection | VERIFIED (changed-files-only size check; hook IO capped; `maxBuffer` bounds) |
| Backup integrity + disaster recovery | VERIFIED (SHA-256 manifest endpoint; fresh-instance restore incl. security state) |
| Organization security policies | VERIFIED (org policy endpoint: require protection, deny force-push, secret scanning, max file size) |
| Security regression testing | VERIFIED (v13 suite runs attacks every release) |

## Behaviour change note (intentional)
Direct pushes to the default/protected branch are now denied for everyone; code lands via feature branch + PR merge (the CEO-gated flow GitMyn was designed around). Legacy harnesses (integration/v12) were updated to this secure flow; all 66 original checks still pass under it.

## Residual risks (honest)
1. Host/root compromise defeats hooks (inherent to any self-hosted forge).
2. Secret patterns are deterministic — novel secret formats can slip; Forgejo push protection + rotation discipline remain necessary.
3. Rate limiting is in-process (single instance).
4. Live Forgejo enforcement unverified until Docker-host run.

## Verdict
Critical gates **closed and verified** on LocalEngine. Ready for Forgejo pilot verification on a Docker host, then CEO cutover decision. No production deployment implied.
