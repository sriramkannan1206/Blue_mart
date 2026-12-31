# GitMyn V1.2 — API Reference (delta from V1.1)

Base: `http://<host>:4173`. Auth: session cookie (`gitmyn_session`, HttpOnly) + `x-csrf-token` for session mutations, or `Authorization: Bearer gm_pat_…` / Basic (Git). Errors: `{ "error": { "code", "message" } }`.

## Auth & account
| Method & path | Notes |
| :--- | :--- |
| `POST /api/auth/register` | Rate-limited. Returns user + csrf; sets cookie. |
| `POST /api/auth/login` | Locked after ≥5 failures (429, exponential backoff). |
| `POST /api/auth/logout` | Revokes current session. |
| `POST /api/auth/logout-all` | Revokes all sessions + all PATs. |
| `GET /api/auth/sessions` | Lists own sessions (id, created, lastSeen, expires). |
| `GET /api/auth/me` | Includes `via` and PAT `scopes` when applicable. |
| `GET/POST /api/auth/tokens` | POST body: `{ name, scopes[], expiresInDays? }`. Allowed scopes: `repo`, `repo:read`, `repo:write`, `read`, `write`, `*`. Plaintext shown once. |
| `DELETE /api/auth/tokens/:id` | Revokes token. |

## System
| `GET /api/health` | version, engine, db health, uptime. |
| `GET /api/health/ready` | 200/503 readiness probe. |
| `GET /api/extensions` | Capability registry with honest statuses (`deterministic-partial` for Intelligence). |

## Repositories (unchanged unless noted)
- `POST /api/repos` — validates name (no trailing `.git`), default branch, secret scan on description; PAT must allow write.
- `GET/POST /api/repos/:o/:n/protection` — `{ branch, requiredApprovals (0–5), requireReviews }` (admin).
- `GET /api/repos/:o/:n/compare?base&head` — real diff + files + `mergeable`/`conflicts`.
- `GET /api/repos/:o/:n/search?q&ref` — `git grep` code search.
- `POST /api/repos/:o/:n/scan` — `{ content }` → secret-scan hits (read role).
- `GET /api/repos/:o/:n/intelligence?ref` — deterministic architecture/deps/index/secretHits/docsDraft + AI-review interface status.

## Issues / Pulls
- Issues: `POST` accepts `labels[]`, `assignees[]`, `milestone`; `PATCH /issues/:n` updates state/title/body/labels/assignees/milestone; `POST /issues/:n/comments`.
- Pulls: `POST` validates head/base exist; `GET /pulls/:n` includes real `comparison` (diff/files/mergeable/conflicts); `POST /pulls/:n/reviews` `{ verdict: approve|request_changes|comment, body }`; `POST /pulls/:n/comments` `{ body, path?, line? }` (inline); `POST /pulls/:n/merge` enforces branch protection + conflict check, performs real merge (LocalEngine) → `{ pull, merge: { sha } }`.
- Secret scan runs on titles/bodies of issues, PRs, reviews, comments (400 `SECRET_DETECTED`).

## Orgs, search, dashboard, audit
- `POST/GET /api/orgs`; `POST /api/orgs/:slug/members` `{ username, role }` (org owner/admin).
- `GET /api/search?q` — repos + issues + pulls + code across visible repos.
- `GET /api/dashboard` — counts + recent activity (own visible scope).
- `GET /api/activity`, `GET /api/audit` — signed-in; audit entries never contain credentials.

## Git transport
`/git/:owner/:name.git/...` (LocalEngine): 401 challenge when unauthenticated, 403 when role/scope insufficient; PAT scopes apply (`repo:read` cannot push).
