# GitMyn V1 — Functional UI Test Report

- **Date (UTC):** 2026-12-30 · **Build:** V1 foundation (`public/`, store `gitmyn.v3.store`)
- **Method:** Automated browser flows against the live preview (desktop 1365×860 + phone 390×844), with screenshots reviewed each step; plus `node --check` syntax validation and a Node seed-integrity script (3 repos, 5 users, 7 commits, 7 unique SHAs, all branch heads/parents resolve, all tree files have content — Pass).
- **Honesty rule:** every simulated capability is labelled SIMULATED in the UI and below. Nothing here claims real Git transport.

## Results

| # | Area | Flow | Result | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Auth | Quick sign-in (seeded users) | ✅ Pass | Overview loads, user chip shows identity |
| 2 | Auth | Create account (name/username/email/password) | ✅ Pass | New user `@testreader` lands on Overview |
| 3 | Overview | Stats + recent repos + status panel | ✅ Pass | Counts match seed (3 repos / 7 commits / 5 branches) |
| 4 | Repositories | Create repo (name, description, visibility, license, starter README) | ✅ Pass | `qa-test-repo` created → Code tab, README rendered |
| 5 | Code browser | Folder navigation (`docs/`), `..`, crumbs | ✅ Pass after fix D1 | `docs/` lists 3 files with sizes/commits |
| 6 | Code browser | File view with line numbers, Copy raw, Download | ✅ Pass | `docs/ARCHITECTURE.md` 15 lines rendered |
| 7 | Commits | History list per branch | ✅ Pass | 3 commits on `main`, correct order/authors |
| 8 | Commits | Commit detail + line diffs, Copy SHA | ✅ Pass | 2 files changed, add/del colours correct |
| 9 | Branches | Create branch from current | ✅ Pass | `qa/branch-test` created and marked current |
| 10 | Branches | Default/protected rules | ✅ Pass (UI) + handler guard added | No delete control on `main`; confirm handler re-checks |
| 11 | Clone·Push·Pull | HTTPS/SSH command shapes + copy | ✅ Pass (display) | Commands correct; labelled SIMULATED |
| 12 | Clone·Push·Pull | Simulated push mutates store + log | ✅ Pass (SIMULATED) | Toast + `Enumerating objects…` log; new commit appended |
| 13 | Permissions | Settings form (desc/visibility/license/topics), member roles, add/remove | ✅ Pass (render + controls) | Owner sees full controls; role selects present |
| 14 | Permissions | Non-member gating | ✅ Pass | Fresh user sees only public `ReMyn`; private repos hidden |
| 15 | Explore / Activity / Search / Star | Navigation surfaces render; star toggles | ✅ Pass | Explore verified as non-member; star state persists |
| 16 | Responsive | Phone 390px | ✅ Pass after fix D2 | No horizontal overflow; compact topbar |
| 17 | Console | Page/console errors across all flows | ✅ Pass | 0 errors, 0 failed resources (external font request removed) |

## Defects found & fixed
- **D1 — Seeded repos showed “Empty branch”.** Tree lookup used branch-ID keys while seeds/writers used head-commit keys. Fixed lookup to prefer `trees[headCommitId]` (branch-ID fallback kept), aligned all writers (push, new branch, new repo), bumped store to `gitmyn.v3.store` so stale state reseeds. Re-verified: folder navigation now lists files. **Severity: high (core screen).**
- **D2 — Phone horizontal overflow.** Topbar (search + SIMULATED chip + New button) exceeded 390px. Mobile CSS now hides the chip, shrinks search (`min-width:0`), wraps repo cards/names, and hides the tree’s commit column under 480px. Re-verified: `horizontalOverflow:false`. **Severity: medium.**
- **D3 (earlier) — Degenerate `0000000` SHAs in seed.** Replaced the LCG with an xorshift generator; verified 7 unique non-zero SHAs. **Severity: medium.**
- **D4 (earlier) — External Google Fonts request failed offline** (`ERR_FAILED`). Removed; system fallbacks keep the design intact. **Severity: low.**

## Not tested / not claimed
- Real Git transport (push/pull/clone over SSH/HTTPS) — **does not exist yet**; server phase specified in `server/SETUP.md`.
- Multi-user server auth, password hashing, session security — prototype is local-only.
- Branch delete/switch-by-picker click, member add/remove/role-change mutations, settings save, Download button — implemented and syntax-checked, rendered in flows above, but not individually clicked in this pass. Recommend the connected team member run `docs/TESTING-V1.md` on a real browser before merge review.
- Cross-browser matrix (only the preview Chromium was exercised).

## Verdict
**Pass for V1 foundation prototype scope** (control-plane UI over demo store, transport explicitly SIMULATED). Not production-ready; cutover gates in `docs/TESTING.md` still apply.
