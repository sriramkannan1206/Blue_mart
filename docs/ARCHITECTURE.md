# GitMyn — Architecture (Phase 1 Draft)

## Core Principle
Do **not** reimplement Git storage/packfiles from scratch. Use native `git` / Smart HTTP / SSH transport.

## Options to Evaluate in Phase 2
1. **Self-hosted OSS fork/wrapper (e.g., Forgejo/Gitea API + custom Myn UI):** Fastest path to mature Git, PRs, SSH, and webhooks.
2. **Custom control plane over bare Git repos + libgit2/git CLI:** Maximum Myn UI/AI integration flexibility, slower security hardening.

## Ecosystem Integration
- Webhooks trigger **DeMyn** builds and **ReMyn** status sync.
- **Besie AI** connects via scoped read-only tokens for PR review and repo Q&A.
- Automated encrypted bare-repo bundle backups to Google Drive (`Myn-Central/03-Encrypted-Backups/`).
