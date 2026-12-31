# GitMyn — V1 Architecture & Execution Plan

- **Date (UTC):** 2026-12-30
- **Agent:** Freecode Cloud collaborating agent
- **Status:** Proposed (needs CEO approval to lock — per `AGENTS.md`, decisions are logged as `Proposed`)
- **Risk note:** This V1 is a **working foundation prototype** built in the Freecode Cloud workspace. It is **not** production, has **no real Git transport**, and must not replace GitHub for any active repo. Real push/pull/clone requires the self-hosted server phase (§5).

## 1. Design decision (Phase 2 evaluation, V1 working recommendation)

| | Option A — Forgejo/Gitea-class engine + custom Myn UI | Option B — Custom control plane over bare Git repos |
| --- | --- | --- |
| Time to real push/pull/PRs | Fast (mature Smart HTTP + SSH) | Slow (security hardening is on us) |
| ₹0 feasibility | ✅ Free self-hosting | ✅ Free self-hosting |
| UI/AI flexibility | Medium (API + theme) | Maximum |
| Backup/audit burden | Lower | Higher |

**V1 recommendation:** Build the Myn control plane + original UI now against an engine-agnostic data layer; run **Forgejo/Gitea locally (Docker) as the transport engine behind it** in the server phase. This honours "evaluate mature OSS foundations before building custom components" while keeping the premium GitMyn interface ours. Custom bare-repo engine remains a fallback if the OSS engine fails the Phase 2 criteria. **Decision stays `Proposed` until CEO approval.**

## 2. V1 functional foundation (this workspace — SIMULATED transport, REAL app logic)

Built as a single-page app (`index.html` + `src/styles.css` + `src/app.js`) served by a tiny Worker. Data lives in a versioned in-browser store (`localStorage`, seeded demo workspace) behind a small repository layer that mirrors the future REST API, so swapping to a real backend later touches one module.

- **User authentication:** sign-in / create account (local-only prototype accounts; passwords never leave the browser in this phase — server phase must use salted hashing + sessions/tokens). Session persists and can sign out.
- **Repository creation & management:** create (name, description, visibility, license, default branch), list with search/filter/sort, edit description/visibility, delete with confirmation, star/watch.
- **Source code browser:** folder navigation, file viewer with line numbers, README rendering (basic Markdown), file sizes, last-commit per entry.
- **Commit history:** commit list per branch, commit detail with changed files and line-level diffs, copy SHA.
- **Branch management:** switch branch, create branch from current branch, compare counts, set default branch, delete non-default branch.
- **Repository access permissions:** owner/admin/write/read roles per collaborator; role picker; visibility gates content (private repos hidden from non-members in the demo switcher).
- **Git push/pull/clone:** represented honestly — Clone panel shows the real command shape (`git clone …`, SSH/HTTPS variants) and a **SIMULATED** push/pull simulation that mutates the local demo store so the workflow is demonstrable. No fake claims: the UI labels simulation explicitly.

## 3. Data model (mirrors future API)

```
User      { id, username, name, email, avatarHue, role }
Session   { userId, signedInAt }
Repo      { id, ownerId, name, description, visibility: public|private,
            defaultBranch, license, topics[], starredBy[], watchers,
            createdAt, updatedAt }
Branch    { id, repoId, name, protected, headCommitId, ahead, behind }
Commit    { id, repoId, branchId, sha, message, body, authorId,
            timestamp, parents[], changes[{path,status,additions,deletions,diff[]}] }
TreeNode  { repoId, branchId, path, type: file|dir, size, content?, lastCommitId }
Member    { repoId, userId, role: owner|admin|write|read }
```

Persistence: `localStorage` key `gitmyn.v1.store` (schema v1), seeded on first run with a demo Myn workspace (repos: `GitMyn`, `Myn-Central`, `DeMyn`, `ReMyn` — the last three as read-only context mirrors). A "Reset demo data" action restores the seed.

## 4. Interface

Original "forge ledger" identity: petrol-slate panels (`#0E1B1E`, `#13262B`), copper accent (`#C87F4A`), warm bone text (`#EDE6D6`), Space Grotesk display + Inter body + JetBrains Mono for code/SHAs. Left rail navigation (Overview, Repositories, Explore, Activity), top bar with search + user menu, repo workspace with tabs (Code, Commits, Branches, Settings/Access). No copied GitHub chrome.

## 5. Server phase (next milestone — needs a host; ₹0 path)

Self-host on existing hardware or free tier: Forgejo/Gitea in Docker → bare repos on disk → GitMyn control plane calls its API → SSH keys + scoped PATs (hashed at rest) → pre-receive secret-scan hook → webhook HMAC emitter to DeMyn/ReMyn → nightly encrypted `git bundle` backups to Drive folder `1wrV80BHe-3rxFCay3VQ1wHvzh0aMU-XU` → restore drill. Cutover to replace GitHub only after CEO-approved parity + security audit (`docs/TESTING.md`).

## 6. Execution plan

1. ✅ Context retrieval + this plan (this document).
2. ✅ V1 foundation app (auth, repos, browser, commits, branches, permissions, simulated transport).
3. Preview + automated flow tests; fix defects.
4. Handover checkpoint + Myn Central update draft (`docs/HANDOVER-CHECKPOINT.md`, `docs/MYN-CENTRAL-UPDATE.md`).
5. Next slice (server phase): engine spin-up script + API client swap; secret-scan hook; backup/restore drill.
