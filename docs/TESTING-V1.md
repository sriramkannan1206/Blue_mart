# GitMyn V1 — Manual QA Checklist

Automated browser verification covered the sign-in screen and overview dashboard. The checks below still need a human (or connected agent) pass. Mark each `Pass / Fail / Blocked` and note `REAL` vs `SIMULATED`.

## Auth
- [ ] Quick sign-in as `sriramkannan` (owner) lands on Overview.
- [ ] Create account with a new username/email; sign out; sign back in with the form.
- [ ] Invalid email / short password / duplicate username show errors.

## Repositories
- [ ] Create repo (private + starter README) → opens in Code tab.
- [ ] Search + filter (All / Owned / Starred / Public) + sort work on Repositories page.
- [ ] Star/unstar updates counts. Settings: change description/visibility/license/topics, save.
- [ ] Owner deletes a throwaway repo (danger zone).

## Code browser & commits
- [ ] Folders navigate (`docs/`), `..` goes up, crumbs work.
- [ ] File view shows line numbers; Copy raw and Download work; README renders.
- [ ] Branch picker switches trees; latest-commit bar matches branch head.
- [ ] Commits tab lists history; commit detail shows diffs; Copy SHA works.

## Branches & permissions
- [ ] Create branch from current; switch; delete a non-default, unprotected branch.
- [ ] Settings & access: add collaborator, change role, remove collaborator.
- [ ] Sign in as a non-member (e.g. create a fresh account): private GitMyn repo is hidden/blocked; public ReMyn is readable; push controls disabled.

## Clone · Push · Pull (SIMULATED)
- [ ] HTTPS/SSH clone commands copy correctly.
- [ ] Simulated push appends a commit + `SIMULATED-PUSH.txt`; simulated pull logs "up to date".

## Cutover gates (still required before replacing GitHub — `docs/TESTING.md`)
- [ ] Real clone/push/pull conformance against the self-hosted engine.
- [ ] RBAC isolation tests with real accounts.
- [ ] Webhook HMAC verification (DeMyn/ReMyn).
- [ ] Encrypted backup bundle + restore drill to Drive.
- [ ] Secret-scanning pre-receive hook.
