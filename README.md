# GitMyn

Independent source-code management and developer collaboration platform for the **Myn** ecosystem (future replacement for GitHub).

- **Strategy:** Build on the **existing Git protocol** and proven open-source components instead of rebuilding Git internals from scratch.
- **Temporary Home:** GitHub remains our active SCM until GitMyn passes parity, security, and backup audits.
- **Myn Central Hub:** https://app.notion.com/p/446efb7d196e81e59b77d94a2ac25adc
- **Additional Spend:** ₹0 (local/OSS first)

## Planned Capabilities
- Git hosting (public & private repos, push/pull/clone/commit)
- Branches, pull requests, code reviews, issues, projects, releases
- Org/team RBAC, webhooks, APIs, CI/CD runner hooks
- Security scanning & AI-assisted code review
- GitHub import/export and native integration with **DeMyn**, **ReMyn**, and **Besie AI**

## V1 Foundation (prototype)
A working control-plane prototype lives in `public/` — authentication, repository creation/management, source code browser, commit history with diffs, branch management, and per-repository permissions. Git push/pull/clone is **simulated** in this phase; real transport arrives with the self-hosted server phase. See `docs/V1-ARCHITECTURE.md`, `docs/CONTEXT-RETRIEVAL-REPORT.md`, and `docs/HANDOVER-CHECKPOINT.md`.
