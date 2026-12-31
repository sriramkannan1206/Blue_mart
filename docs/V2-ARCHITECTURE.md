# GitMyn V2 — Architecture Roadmap (implementation-ready, no new external dependencies)

> V1.3 preserves the invariant architecture: **GitMyn control plane (SQLite) → engine adapter (LocalEngine | Forgejo) → real Git**. V2 modules plug into the same seams (`/api/extensions`, engine interface, audit trail). Everything below is designed to run at ₹0 on Myn-owned/LAN hardware with free tools only.

## Module designs

### GitMyn Intelligence (AI repository understanding)
- **Now (V1.3):** deterministic index (symbols/imports/languages), architecture, dependency map, impact analysis, doc drafts — `server/backend/intelligence.js`.
- **V2:** incremental indexing on push (hook → queue), embeddings stored locally (sqlite-vec / flat files), provider-agnostic review hook (`GITMYN_AI_REVIEW_URL`, operator-configured; default off). Guardrails: read-scope tokens only, outputs attributed (model, prompt hash, time), no auto-merge.

### GitMyn Workforce (multi-agent coordination)
- Task/claim model already contracted. V2: claim leases with heartbeat + expiry, per-agent isolated branches/worktrees, handover records in audit, CEO-gated merges unchanged. Runs as local workers; no external orchestrator required.

### GitMyn Studio (browser IDE)
- Ephemeral per-session containers (rootless Podman/Docker where available), WebSocket terminal behind session auth, workspace = clone of a branch. Secrets injected per-session via env, never baked into images. Falls back gracefully where containers unavailable (read-only editor mode).

### GitMyn Shield (advanced security intelligence)
- **Now:** pre-receive secret scan, dep scan, quotas, org policies, dashboard, alerts.
- **V2:** entropy-based secret detection, push-protection parity across engines, scheduled full-history scans, Dependabot-style PRs from free OSV data (offline mirror), policy-as-code per org.

### GitMyn Quality (automated testing)
- Check runs on PRs (local CI runner: `npm test` / pytest / go test discovered from tree), commit statuses, required-checks gate before merge — extends branch protection.

### GitMyn Analytics (engineering intelligence)
- Aggregates over existing audit/activity/trains: cycle time, review latency, readiness scores. Privacy rule retained: aggregates only, no individual surveillance exports.

### Ecosystem integrations
- **Myn Central:** handover/ADR sync via the existing Notion connector flow (team member posts; GitMyn emits signed webhook payloads).
- **Besie AI:** scoped read-only PAT (`repo:read`) — enforced in V1.3.
- **DeMyn:** HMAC-signed build webhooks on push/merge.
- **ReMyn:** status feed from `/api/dashboard` + audit events.

## Sequencing (CEO-gated each step)
1. Forgejo Docker pilot verification (V1.3 gate) → 2. Incremental Intelligence index + AI review hook → 3. Quality check-runs → 4. Studio read-only → editable → 5. Workforce leases. No step introduces paid services or a GitHub dependency.
