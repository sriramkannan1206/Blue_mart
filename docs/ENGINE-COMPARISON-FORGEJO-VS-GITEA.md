# GitMyn Engine Comparison — Forgejo vs Gitea

- **Date (UTC):** 2026-12-30 · **Status:** Proposed (CEO approval required to lock, per `AGENTS.md`)
- **Scope:** Real Git server engine behind the GitMyn interface (`docs/V1-ARCHITECTURE.md` §5). Both engines are free, open-source, self-hostable at ₹0. Sources: Contabo, Botmonster, TechLogHub, Aside House, SelfHostIndex, ValeByte, SelfHostVPS (2026 comparisons) — see References.

## TL;DR
Forgejo and Gitea are near-identical for GitMyn's core needs (clone/push/PRs/issues/webhooks/API, ~200–512 MB RAM, Docker or single binary, SQLite for small installs). They diverged mainly on **governance, licence, and roadmap**. **Recommendation for GitMyn: Forgejo** — community-governed under a non-profit, GPLv3, quarterly releases with a yearly LTS (15-month support), ForgeFed federation work, and moderation/quota admin features. Gitea remains the fallback if a future need (e.g. MSSQL, fastest enterprise CI/registry features) outweighs governance. **This is a recommendation only — the CEO decides.**

## Comparison

| Axis | Gitea | Forgejo | GitMyn relevance |
| :--- | :--- | :--- | :--- |
| Origin / governance | Founded 2016; now stewarded by Gitea Ltd (company), commercial edition + Gitea Cloud | Forked from Gitea in 2022 over commercialization concerns; governed by Codeberg e.V. (non-profit), fully community-led | Myn wants independence from outside forges — community governance aligns with that goal and removes single-vendor direction risk |
| Licence | MIT | GPLv3 (since v9 series) | GPLv3 is fine for unmodified self-hosting; noted asymmetry: Forgejo can take Gitea's MIT code, not vice versa. If Myn ever forks the engine, licence counsel needed either way |
| Core Git hosting | Repos, PRs, issues, branches, webhooks, REST API | Same core, near-identical UI & data model | Tie — both satisfy V1 needs |
| CI/CD (Actions-compatible) | Gitea Actions + `act_runner`; shipping CI/registry features faster | Forgejo Actions + `forgejo-runner`; compatible, slightly behind on features | Phase 4 need. Gotcha on both: runner labels must match job images or jobs queue forever |
| Package registry | npm, PyPI, Maven, container, Helm, Cargo, Go, Debian… | Same list (shared lineage) | Tie. Using the forge as container registry = one auth system, one backup |
| Federation | None planned | Experimental ForgeFed/ActivityPub (federated stars today; issues/PRs in progress) | Nice-to-have: federate GitMyn with other Myn/community forges later |
| Databases | SQLite, PostgreSQL, MySQL/MariaDB, MSSQL | SQLite, PostgreSQL, MySQL/MariaDB (no MSSQL) | GitMyn: SQLite first, PostgreSQL later — no MSSQL need |
| Windows server | Supported (Windows service) | Dropped Windows support in 2024 | GitMyn will run on Linux/Docker — no impact |
| Release cadence | Larger, less frequent minors; no formal LTS track | ~Quarterly stable (3-month support) + one LTS/year supported 15 months | LTS matters for a ₹0, low-ops internal forge — fewer forced upgrades |
| Admin features | Solid; enterprise features behind commercial edition | Moderation tools, early soft-quota (disk caps) | Quotas help protect the single ₹0 box |
| Migration between them | Gitea ≤1.22 → Forgejo in-place documented | Divergence since the fork means newer Gitea needs a careful version path | Pick deliberately; test migration is still an evening, not a project |
| Resource use | ~200–512 MB RAM small teams; 1 vCPU/1 GB personal, 2 vCPU/2–4 GB team+PostgreSQL | Same class | ₹0: runs on existing hardware / smallest free tier; CI runners are the real consumer |

## Decision matrix for GitMyn (weighted)

| Criterion (weight) | Forgejo | Gitea |
| :--- | :--- | :--- |
| Independence & governance fit (high) | ✅ Community non-profit | ⚠️ Company-directed |
| ₹0 self-host cost (high) | ✅ Equal | ✅ Equal |
| Upgrade predictability / LTS (high) | ✅ Yearly LTS, 15-mo support | ⚠️ No formal LTS |
| API-first integration (DeMyn/ReMyn/Besie) (high) | ✅ REST API + webhooks, HMAC | ✅ Same |
| CI maturity today (medium) | ⚠️ Slightly behind | ✅ Slightly ahead |
| Federation roadmap (low) | ✅ Experimental | ❌ None |
| Licence simplicity if we fork (low) | ⚠️ GPLv3 | ✅ MIT |

## Recommendation
**Select Forgejo** as the GitMyn transport engine, behind the existing GitMyn interface via its REST API. Keep the data layer engine-agnostic (as built in V1) so a later switch to Gitea stays possible. Log this in Cross-Product Decisions & ADRs as **Proposed**; CEO approval locks it.

## References
- Contabo — "Gitea vs Forgejo: Which to Self-Host? (2026)": https://contabo.com/blog/gitea-vs-forgejo/
- Botmonster — "Gitea vs Forgejo, which self-hosted Git server to pick": https://botmonster.com/self-hosting/gitea-vs-forgejo/
- TechLogHub — "Gitea vs Forgejo (2026)": https://techloghub.com/compare/gitea-vs-forgejo
- Aside House — "Gitea vs Forgejo: Self-Hosted Git Compared": https://asidehouse.com/story/gitea-vs-forgejo-self-hosted-git-compared/
- SelfHostIndex — "Forgejo vs Gitea: Self-Hosted Comparison (2026)": https://selfhostindex.com/compare/forgejo-vs-gitea/
- ValeByte — "Gitea vs Forgejo 2026: Picking a Self-Hosted Git Server": https://valebyte.com/en/blog/gitea-vs-forgejo-2026-picking-a-self-hosted-git-server/
- SelfHostVPS — "Gitea vs Forgejo in 2026": https://selfhostvps.com/en/gitea-vs-forgejo/
