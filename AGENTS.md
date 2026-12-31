# GitMyn — Persistent Agent Rules

Auto-loaded rules for Antigravity and compatible AI agents working in `sriramkannan1206/GitMyn`.

## Leadership & Roles
- **Founder & CEO:** Sriram K K (final authority on vision, scope, billing, production deploys, `main` merges)
- **Technical Director:** Claude
- **Dev, Coordination & Verification:** ChatGPT (Myn / Captain)
- **Primary Workspace:** Antigravity

## Canonical Knowledge
- **Myn Central Intelligence (Notion):** https://app.notion.com/p/446efb7d196e81e59b77d94a2ac25adc
- **Central Repo:** https://github.com/sriramkannan1206/Myn-Central
- Retrieve relevant context via `notion-search` / `notion-fetch` before editing (avoid heavy SQL queries to preserve shared Notion quota).

## Standing Constraints
- **₹0 additional spend:** Google AI Pro (5 TB Drive) + free/open-source tiers only.
- **No secrets or raw transcripts** in Git, Notion, or shared Drive.
- **Isolated branches:** Never push unreviewed feature work directly to `main`; record `REAL` vs `SIMULATED` verification and handover checkpoints.

## Architecture Rule
- Reuse the standard Git protocol and evaluate mature OSS foundations (e.g., Gitea/Forgejo-class architecture or Git bare repos + Go/Node service) before building custom components.
- Never replace GitHub for active company repos until CEO approves cutover after security & backup testing.

---

## Myn Central Intelligence Integration (Phase 3)

### Authoritative Myn Central Anchors
- **Myn Central Intelligence Hub:** https://app.notion.com/p/446efb7d196e81e59b77d94a2ac25adc (`446efb7d-196e-81e5-9b77-d94a2ac25adc`)
- **Central Knowledge Index DB:** https://app.notion.com/p/446efb7d196e81cfb391f66416d5bb5a (`collection://446efb7d-196e-8112-84bc-000b3b20e25e`)
- **Cross-Product Decisions & ADRs DB:** https://app.notion.com/p/446efb7d196e810aa1abd97b5bc8d4e2 (`446efb7d-196e-810a-a1ab-d97b5bc8d4e2`)
- **Shared Cross-Agent Notion Skill:** https://app.notion.com/p/446efb7d196e81fd8f18c46ce0df1d20 (`446efb7d-196e-81fd-8f18-c46ce0df1d20`)
- **Product Notion Hub:** https://app.notion.com/p/446efb7d196e8160ab8bce210e823fb9
- **Company 5 TB Drive Root:** https://drive.google.com/drive/folders/11eZ_iiOiIg45CW5Qipdi4PCplfbtoe6V
- **Product Drive Folder (`Myn-Central/02-Products-Docs-and-Design/gitmyn`):** https://drive.google.com/drive/folders/1EZlvxMSm4DcED2M2pFLk5LYyxAnYG9c5
- **Shared Context Manifest:** `sriramkannan1206/Myn-Central/config/myn_central_manifest.json` & `.agents/myn_central_context.json`

### Leadership & Governance
- **Founder & CEO:** Sriram K K — final authority on vision, brand, scope, billing, `main` merges, and production deployments.
- **Technical Director:** Claude — architecture, implementation leadership, security/DB review.
- **Dev / Coordination / Verification:** ChatGPT (Myn / Captain) — development, coordination, independent QA, approved UAT ops.
- **Primary Engineering Workspace:** Antigravity.

### Project-Specific Knowledge Boundaries & Guardrails
- Role: Independent Git hosting & PR/CI platform (future GitHub replacement after parity, security audit, and CEO approval).
- Preserve existing `AGENTS.md` and open Phase 2 architecture PR #1 untouched.
- **Strict ₹0 Additional Budget:** Use only existing Google AI Pro (5 TB Drive) and free/open-source tiers.
- **Complete Pal Personal Isolation:** NEVER read, search, index, or reference `Myn-Central-PRIVATE-PAL/` or `sriramkannan1206/Pal` personal data from this project.
- **No Production Changes / No Direct `main` Pushes:** Work only on isolated feature branches and PRs. Never merge PRs or deploy to production without explicit CEO approval.
- **No Secrets or Raw Transcripts:** Never commit or upload credentials, API keys, tokens, private keys, or raw chat transcripts.

### Mandatory Pre-Task Context Retrieval (Quota-Safe)
Before editing code or docs:
1. Load the `myn-central-coordination` skill (Antigravity) or Notion Skill (`446efb7d-196e-81fd-8f18-c46ce0df1d20`).
2. Search **Central Knowledge Index** and **Cross-Product Decisions & ADRs** using `notion-search` (1–3 keywords) or direct `notion-fetch` by page ID (avoid heavy SQL `query_data_sources` calls).
3. Check the Product Notion Hub, `git status`, active branches, and open PRs (`gh pr list --state open --limit 30`).
4. Emit a 5-line **Preflight Brief** (Repo/Branch/PRs · Active Owners · Locked Decisions · Blockers · Planned Scope).

### Standard Progress Reporting, Decision Tracking & Session Handover
- **Decision Tracking:** Log any architectural or policy decision candidate in **Cross-Product Decisions & ADRs** (`Proposed` / `Needs CEO Approval`) and index it in **Central Knowledge Index** — never mark `Locked` without CEO approval.
- **Progress Reporting:** Report Product · Date UTC · Milestone Status (`On Track / At Risk / Blocked / Completed`) · Verified Deliverables (`REAL` vs `SIMULATED` with SHA/PR/test counts) · Release Gates · Blockers · Next Slice.
- **Mandatory Session Handover Checkpoint:**
  - `Date (UTC)` · `Agent / Model` · `Product / Repo` · `Branch / Commit SHA / PR`
  - `Completed & Verified` (`REAL` vs `SIMULATED` exact commands & counts)
  - `Changed Files & File Claims Released`
  - `Open Blockers / Non-Claims`
  - `Exact Next Action`
