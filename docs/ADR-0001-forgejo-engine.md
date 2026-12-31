# ADR-0001 — Forgejo as GitMyn's Initial Self-Hosted Git Engine

- **Status:** ✅ **CEO APPROVED** — Sriram K K, Founder & CEO, 2026-12-30
- **Context:** GitMyn V1.1 "Real Git Engine Integration". Comparison of Forgejo vs Gitea in `docs/ENGINE-COMPARISON-FORGEJO-VS-GITEA.md`.
- **Decision:** Forgejo **15.0.15 LTS** (supported until 15 Jul 2027) is GitMyn's initial self-hosted Git engine, deployed via Docker (`server/forgejo/docker-compose.yml`, image `codeberg.org/forgejo/forgejo:15.0.15`).
- **Architecture consequence:** Forgejo-specific code is isolated in `server/backend/engine/forgejo-engine.js` behind the same interface as `LocalEngine`. The GitMyn control plane (auth, RBAC, repos, issues, PRs) and the original GitMyn UI are GitMyn's own — Forgejo is a replaceable transport/storage engine, not the product. A future native GitMyn engine implements the same interface and flips `GITMYN_ENGINE`.
- **Rationale (from comparison):** community non-profit governance (Codeberg e.V.) fits Myn's independence goal; yearly LTS gives predictable ₹0 ops; REST API + webhooks integrate with DeMyn/ReMyn/Besie; GPLv3 acceptable for unmodified self-hosting (see licence review in `docs/SECURITY-ASSESSMENT-V1.1.md`).
- **Constraints reaffirmed:** ₹0 spend; no production deployment until cutover gates pass (`docs/TESTING.md`, `server/SETUP.md` §6); no GitHub replacement without a further CEO decision after pilot + backup-restore drill.
