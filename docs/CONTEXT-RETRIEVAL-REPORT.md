# GitMyn — Context Retrieval Report (V1 Kickoff)

- **Date (UTC):** 2026-12-30
- **Agent:** Freecode Cloud collaborating agent (GitMyn V1)
- **Product / Repo:** GitMyn / `sriramkannan1206/GitMyn`
- **Sources checked:** This workspace's local files (`AGENTS.md`, `README.md`, `.agents/myn_central_context.json`, `.agents/skills/myn-context-check/SKILL.md`, `docs/*`, `CONTRIBUTING.md`, `SECURITY.md`, `templates/handover_checkpoint.md`). Direct page reads of the Notion hub and both GitHub repos were attempted and returned no content in this environment.

## 1. What was retrieved (REAL — from local repo files)

### Governance (`AGENTS.md`)
- **Founder & CEO:** Sriram K K — final authority on vision, scope, billing, production deploys, `main` merges.
- **Technical Director:** Claude — architecture, implementation leadership, security/DB review.
- **Dev, Coordination & Verification:** ChatGPT (Myn / Captain).
- **Primary workspace:** Antigravity.

### Canonical anchors (from `AGENTS.md` + `.agents/myn_central_context.json`)
- Myn Central Intelligence Hub (Notion): `446efb7d-196e-81e5-9b77-d94a2ac25adc`
- Central Knowledge Index DB: `446efb7d-196e-81cf-b391-f66416d5bb5a` (data source `collection://446efb7d-196e-8112-84bc-000b3b20e25e`)
- Cross-Product Decisions & ADRs DB: `446efb7d-196e-810a-a1ab-d97b5bc8d4e2`
- Shared Notion skill: `446efb7d-196e-81fd-8f18-c46ce0df1d20`
- Product Notion Hub: `446efb7d196e8160ab8bce210e823fb9`
- Central repo: `sriramkannan1206/Myn-Central`; shared manifest `config/myn_central_manifest.json`
- Drive: company root `11eZ_iiOiIg45CW5Qipdi4PCplfbtoe6V`; product docs `1EZlvxMSm4DcED2M2pFLk5LYyxAnYG9c5` (`Myn-Central/02-Products-Docs-and-Design/gitmyn`); encrypted backups `1wrV80BHe-3rxFCay3VQ1wHvzh0aMU-XU`
- Forbidden boundaries: `Myn-Central-PRIVATE-PAL/`, folder `18F48XCGe7dbVUlw46Q3HvG9xp92Q639i`, `sriramkannan1206/Pal` personal data, raw transcripts, plaintext credentials, unapproved production/main pushes. **None of these were accessed.**

### Existing GitMyn state
- Phase 1 only: governance/vision docs, architecture brief, roadmap, testing standards, security policy, handover template. **No runtime code existed** (`docs/DEVELOPMENT.md`: "No runtime code committed yet").
- Roadmap: Phase 1 (now, docs) → Phase 2 (evaluate OSS Git engine: Forgejo/Gitea-class vs custom control plane over bare repos) → Phase 3 MVP (local instance: auth, repos, push/pull, basic PRs/issues, DeMyn webhook) → Phase 4 (CI, secret scanning, AI review, GitHub import/export, CEO-approved pilot).
- `AGENTS.md` (Phase 3 section) references **Phase 2 architecture PR #1** as an existing open item to preserve untouched. Its live state could not be verified from here.
- Architectural rule: reuse standard Git protocol; evaluate mature OSS foundations before building custom components; never replace GitHub for active repos until CEO approves cutover after security & backup testing.
- Ecosystem: webhooks → DeMyn builds / ReMyn status; Besie AI via scoped read-only tokens; encrypted bare-repo bundle backups to Drive.
- Security requirements: SSH key & scoped PAT auth (hashed at rest), per-repo RBAC, audit logs, branch protection, signed commits, secret-scanning pre-receive hooks, sandboxed CI.

## 2. Missing connector access (reported, not invented)

| Connector | Status in this environment |
| --- | --- |
| Notion (Myn Central Intelligence, KB index, ADRs DB) | ❌ Not accessible — no Notion MCP tools; direct page read returned empty. Notion contents beyond what local files quote are **unverified**. |
| GitHub (`Myn-Central`, `GitMyn`, PR #1, branches) | ❌ Not accessible — no GitHub tools/`gh`; direct page read returned empty. Remote branch/PR state is **unverified**; this workspace snapshot is the only evidence available. |
| Google Drive (product docs, backups) | ❌ Not accessible. No files were read or written there. |
| Creating an isolated remote branch / managing GitHub PRs | ❌ Cannot be done from this cloud workspace. Development proceeds in the local workspace snapshot; the branch name + push/PR steps are documented for a connected agent (Antigravity) to execute. |

**Consequence:** "Update Myn Central" is prepared as `docs/HANDOVER-CHECKPOINT.md` + a ready-to-paste Notion/ADR entry in `docs/MYN-CENTRAL-UPDATE.md`. A connected agent should post these to Notion and log any architecture decision as `Proposed` (never `Locked` without CEO approval).

## 3. Duplicate-work check
Local tree contains zero application code, so the V1 foundation slice below does not duplicate existing development. The Phase 2 engine evaluation (PR #1) remains open and untouched; this V1 work is the Phase 3 MVP *interface + control-plane foundation*, designed so the engine decision plugs in behind the same API-shaped data layer.
