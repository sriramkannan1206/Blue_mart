"use strict";
/**
 * GitMyn V1.2 verification — security regressions, collaboration, intelligence,
 * concurrency/revocation, JSON→SQLite migration, backup→restore.
 * Boots the real server; drives real Git CLI. Run: node test/v12.test.js
 */
const { execFile, execFileSync, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const util = require("util");
const run = util.promisify(execFile);
const results = [];
function check(name, ok, detail = "") { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + String(detail).slice(0, 220) : ""}`); }
async function git(args, cwd) { const r = await run("git", args, { cwd, timeout: 60000 }); return r.stdout.trim(); }

async function boot(port, dataDir, extraEnv = {}) {
  const child = spawn("node", ["-e", "require('./server').server.listen(" + port + ", () => console.log('up'))"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, GITMYN_DATA_DIR: dataDir, GITMYN_PORT: String(port), GITMYN_ENGINE: "local", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error("server did not come up")), 20000);
    child.stdout.on("data", (d) => { if (String(d).includes("up")) { clearTimeout(to); resolve(); } });
    child.on("exit", (c) => { clearTimeout(to); reject(new Error("child exited " + c)); });
  });
  return child;
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gitmyn-v12-"));
  const port = 19000 + Math.floor(Math.random() * 800);
  const base = `http://127.0.0.1:${port}`;
  let child = await boot(port, dataDir);
  const api = async (method, p, body, { token, csrf, cookie } = {}) => {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    if (csrf) headers["x-csrf-token"] = csrf;
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, headers: res.headers, text };
  };

  try {
    /* users */
    const r1 = await api("POST", "/api/auth/register", { name: "Owner One", username: "owner1", email: "owner1@myn.local", password: "owner-pass-123" });
    check("register owner", r1.status === 201);
    check("session cookie HttpOnly+SameSite", /HttpOnly/i.test(r1.headers.get("set-cookie") || "") && /SameSite=Lax/i.test(r1.headers.get("set-cookie") || ""));
    const cookie1 = (r1.headers.get("set-cookie") || "").split(";")[0]; const csrf1 = r1.json.csrf;
    const tok1 = await api("POST", "/api/auth/tokens", { name: "full", scopes: ["repo"] }, { cookie: cookie1, csrf: csrf1 });
    const ownerToken = tok1.json.token;
    const tokRead = await api("POST", "/api/auth/tokens", { name: "readonly", scopes: ["repo:read"] }, { cookie: cookie1, csrf: csrf1 });
    const readToken = tokRead.json.token;
    const r2 = await api("POST", "/api/auth/register", { name: "Reader Two", username: "reader2", email: "reader2@myn.local", password: "reader-pass-123" });
    const cookie2 = (r2.headers.get("set-cookie") || "").split(";")[0];
    const tok2 = await api("POST", "/api/auth/tokens", { name: "qa", scopes: ["repo"] }, { cookie: cookie2, csrf: r2.json.csrf });
    const readerToken = tok2.json.token;
    const r3 = await api("POST", "/api/auth/register", { name: "Stranger", username: "stranger3", email: "s3@myn.local", password: "stranger-pass-123" });
    const tok3 = await api("POST", "/api/auth/tokens", { name: "qa", scopes: ["repo"] }, { cookie: (r3.headers.get("set-cookie") || "").split(";")[0], csrf: r3.json.csrf });
    const strangerToken = tok3.json.token;

    /* rate limiting: 5 bad logins lock */
    let locked = false;
    for (let i = 0; i < 8; i++) { const a = await api("POST", "/api/auth/login", { email: "victim@myn.local", password: "wrong-password" }); if (a.status === 429) { locked = true; break; } }
    check("login rate-limit lockout (429)", locked);

    /* PAT scope: read-only token cannot create repo */
    const scopedDenied = await api("POST", "/api/repos", { name: "scoped-probe" }, { token: readToken });
    check("PAT scope enforcement (read token cannot write)", scopedDenied.status === 403);

    /* secret scan blocks issue with credential */
    const repo = await api("POST", "/api/repos", { name: "v12-private", visibility: "private" }, { token: ownerToken });
    check("create private repo", repo.status === 201);
    const secretIssue = await api("POST", "/api/repos/owner1/v12-private/issues", { title: "leak", body: "api_key = 'supersecretvalue123'" }, { token: ownerToken });
    check("secret-scan blocks credential in issue", secretIssue.status === 400 && secretIssue.json.error.code === "SECRET_DETECTED");
    const scan = await api("POST", "/api/repos/owner1/v12-private/scan", { content: "ghp_1234567890abcdefghijklmnopqrstuv" }, { token: ownerToken });
    check("secret-scan endpoint detects token pattern", scan.status === 200 && scan.json.hits.length > 0);

    /* validation: traversal / bad branch / bad repo name */
    const badRepo = await api("POST", "/api/repos", { name: "../escape" }, { token: ownerToken });
    check("repo name traversal rejected", badRepo.status === 400);
    const badBranch = await api("POST", "/api/repos/owner1/v12-private/branches", { name: "../evil", fromBranch: "main" }, { token: ownerToken });
    check("branch traversal rejected", badBranch.status === 400);
    const badFile = await api("GET", "/api/repos/owner1/v12-private/file?ref=main&path=../secret", null, { token: ownerToken });
    check("file path traversal rejected", badFile.status === 400);

    /* grant, clone, push feature work, PR flow */
    await api("POST", "/api/repos/owner1/v12-private/collaborators", { username: "reader2", role: "write" }, { token: ownerToken });
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), "gm-v12-"));
    const url1 = base.replace("http://", "http://owner1:" + ownerToken + "@") + "/git/owner1/v12-private.git";
    await git(["clone", url1, "repo"], ws);
    const work = path.join(ws, "repo");
    await git(["config", "user.name", "Owner One"], work); await git(["config", "user.email", "owner1@myn.local"], work);
    fs.writeFileSync(path.join(work, "app.js"), "function hello(){ return 42; }\nmodule.exports = { hello };\n");
    fs.writeFileSync(path.join(work, "hello.txt"), "v12 hello\n");
    await git(["add", "-A"], work); await git(["commit", "-m", "initial code"], work);
    /* V1.3: main protected by hook — seed via feature branch + PR merge, then continue on main-based feature/x */
    await git(["checkout", "-b", "feature/seed"], work);
    await git(["push", "origin", "feature/seed"], work);
    const seedPr = await api("POST", "/api/repos/owner1/v12-private/pulls", { title: "Seed initial code", head: "feature/seed", base: "main" }, { token: ownerToken });
    const seedMerge = await api("POST", "/api/repos/owner1/v12-private/pulls/" + seedPr.json.pull.number + "/merge", {}, { token: ownerToken });
    check("git push owner (via protected-branch PR flow)", seedMerge.status === 200);
    await git(["fetch", "origin"], work);
    await git(["checkout", "-B", "main", "origin/main"], work);

    /* unauthorized git ops */
    let anonCloneRejected = false;
    try { await git(["clone", base + "/git/owner1/v12-private.git", "anon"], ws); } catch { anonCloneRejected = true; }
    check("anonymous git clone rejected", anonCloneRejected);
    let strangerCloneRejected = false;
    try { await git(["clone", base.replace("http://", "http://stranger3:" + strangerToken + "@") + "/git/owner1/v12-private.git", "stranger"], ws); } catch { strangerCloneRejected = true; }
    check("non-member git clone rejected (isolation)", strangerCloneRejected);

    /* feature branch + real PR compare + review + protection + merge */
    const br = await api("POST", "/api/repos/owner1/v12-private/branches", { name: "feature/x", fromBranch: "main" }, { token: ownerToken });
    check("create feature branch", br.status === 201);
    await git(["checkout", "-b", "feature/x"], work);
    fs.writeFileSync(path.join(work, "feature.txt"), "feature work\n");
    await git(["add", "-A"], work); await git(["commit", "-m", "feature change"], work);
    await git(["push", "origin", "feature/x"], work);
    const pr = await api("POST", "/api/repos/owner1/v12-private/pulls", { title: "Add feature", head: "feature/x", base: "main" }, { token: ownerToken });
    check("open real PR with branch validation", pr.status === 201 && pr.json.pull.number === 2);
    const prView = await api("GET", "/api/repos/owner1/v12-private/pulls/2", null, { token: readerToken });
    check("PR comparison diff includes feature.txt", prView.status === 200 && /feature\.txt/.test(prView.json.comparison.diff || "") && prView.json.comparison.mergeable === true);
    const badPr = await api("POST", "/api/repos/owner1/v12-private/pulls", { title: "bad", head: "nope-branch", base: "main" }, { token: ownerToken });
    check("PR to nonexistent head rejected", badPr.status === 400);

    /* branch protection blocks merge without approval */
    await api("POST", "/api/repos/owner1/v12-private/protection", { branch: "main", requiredApprovals: 1 }, { token: ownerToken });
    const blockedMerge = await api("POST", "/api/repos/owner1/v12-private/pulls/2/merge", {}, { token: ownerToken });
    check("branch protection blocks unapproved merge", blockedMerge.status === 403 && blockedMerge.json.error.code === "PROTECTION");
    const review = await api("POST", "/api/repos/owner1/v12-private/pulls/2/reviews", { verdict: "approve", body: "looks good" }, { token: readerToken });
    check("approve review recorded", review.status === 201 && review.json.pull.approvals.includes((await api("GET", "/api/auth/me", null, { token: readerToken })).json.user.id));
    const comment = await api("POST", "/api/repos/owner1/v12-private/pulls/2/comments", { body: "inline note", path: "feature.txt", line: 1 }, { token: readerToken });
    check("inline review comment", comment.status === 201 && comment.json.comment.path === "feature.txt");
    const merged = await api("POST", "/api/repos/owner1/v12-private/pulls/2/merge", {}, { token: ownerToken });
    check("merge succeeds after approval (real git merge)", merged.status === 200 && merged.json.pull.state === "merged" && !!merged.json.pull.mergeCommit);
    const mainTree = await api("GET", "/api/repos/owner1/v12-private/tree?ref=main", null, { token: ownerToken });
    check("merged content visible on main", mainTree.json.entries.some((e) => e.path === "feature.txt"));

    /* issues+: labels/assignees/milestone/search */
    const issue = await api("POST", "/api/repos/owner1/v12-private/issues", { title: "Fix login bug xyzzy", body: "details", labels: ["bug"], assignees: ["reader2"], milestone: "v1.2" }, { token: ownerToken });
    check("issue with labels/assignee/milestone", issue.status === 201 && issue.json.issue.milestone === "v1.2");
    const search = await api("GET", "/api/search?q=xyzzy", null, { token: ownerToken });
    check("global search finds issue", search.status === 200 && search.json.issues.length >= 1);
    const codeSearch = await api("GET", "/api/repos/owner1/v12-private/search?q=hello", null, { token: ownerToken });
    check("code search via git grep", codeSearch.status === 200 && codeSearch.json.hits.length >= 1);

    /* intelligence: deterministic */
    const intel = await api("GET", "/api/repos/owner1/v12-private/intelligence?ref=main", null, { token: ownerToken });
    check("intelligence architecture+deps+index", intel.status === 200 && intel.json.architecture.filesIndexed >= 1 && Array.isArray(intel.json.index));
    check("intelligence docs draft generated", intel.status === 200 && /architecture draft/.test(intel.json.docsDraft));
    check("intelligence AI review honestly interface-only", intel.status === 200 && intel.json.aiReview.status === "interface-only");

    /* orgs + dashboard */
    const org = await api("POST", "/api/orgs", { slug: "myn-core", name: "Myn Core" }, { token: ownerToken });
    check("create organization", org.status === 201);
    const dash = await api("GET", "/api/dashboard", null, { token: ownerToken });
    check("engineering dashboard counts", dash.status === 200 && dash.json.counts.repos >= 1);

    /* revocation: collaborator removal + PAT revoke + session revoke */
    const tmpPat = await api("POST", "/api/auth/tokens", { name: "temp", scopes: ["repo"], expiresInDays: 1 }, { cookie: cookie2, csrf: (await api("GET", "/api/auth/me", null, { cookie: cookie2 })).json.csrf });
    const tempToken = tmpPat.json.token; const tempId = tmpPat.json.meta.id;
    const tempWork = await api("GET", "/api/repos/owner1/v12-private/commits", null, { token: tempToken });
    check("temporary PAT works before revocation", tempWork.status === 200);
    await api("DELETE", "/api/auth/tokens/" + tempId, null, { cookie: cookie2, csrf: (await api("GET", "/api/auth/me", null, { cookie: cookie2 })).json.csrf });
    const tempAfter = await api("GET", "/api/repos/owner1/v12-private/commits", null, { token: tempToken });
    check("PAT revocation blocks token", tempAfter.status === 401 || tempAfter.status === 404);

    /* expired PAT (direct DB insert via short expiry mint then manipulate not possible via API; simulate expiry through server env? use DB file manipulation offline later) */
    const collabUser = (await api("GET", "/api/auth/me", null, { token: readerToken })).json.user.id;
    await api("DELETE", "/api/repos/owner1/v12-private/collaborators/" + collabUser, null, { token: ownerToken });
    const afterRevoke = await api("GET", "/api/repos/owner1/v12-private/commits", null, { token: readerToken });
    check("collaborator revocation removes access", afterRevoke.status === 404);

    /* concurrency: parallel repo creates for same user */
    const parallel = await Promise.all([1, 2, 3, 4, 5].map((n) => api("POST", "/api/repos", { name: "conc-" + n }, { token: ownerToken })));
    check("concurrent repo creation (5 parallel)", parallel.every((r) => r.status === 201));

    /* session revocation: logout invalidates cookie */
    const sessReg = await api("POST", "/api/auth/register", { name: "Temp User", username: "tempuser", email: "temp@myn.local", password: "temp-pass-123" });
    const tCookie = (sessReg.headers.get("set-cookie") || "").split(";")[0]; const tCsrf = sessReg.json.csrf;
    const meBefore = await api("GET", "/api/auth/me", null, { cookie: tCookie });
    await api("POST", "/api/auth/logout", {}, { cookie: tCookie, csrf: tCsrf });
    const meAfter = await api("GET", "/api/auth/me", null, { cookie: tCookie });
    check("session revocation on logout", meBefore.status === 200 && meAfter.status === 401);

    /* compare endpoint */
    const cmp = await api("GET", "/api/repos/owner1/v12-private/compare?base=main&head=feature/x", null, { token: ownerToken });
    check("compare endpoint", cmp.status === 200 && typeof cmp.json.diff === "string");

    /* health */
    const health = await api("GET", "/api/health", null, {});
    check("health monitoring endpoint", health.status === 200 && health.json.db.ok === true && health.json.version === "1.2.0");

    /* audit has no secrets */
    const audit = await api("GET", "/api/audit", null, { token: ownerToken });
    check("audit log present without credentials", audit.status === 200 && !/gm_pat_|owner-pass/.test(JSON.stringify(audit.json.audit)));

    /* backup + REAL restore into fresh data dir */
    const backupOut = path.join(os.tmpdir(), "gm-v12-backup-" + Date.now() + ".tar.gz");
    // include WAL sidecars if present; server uses WAL so tar the db + repos
    // Stop server first so WAL is checkpointed into gitmyn.db (honest backup point).
    child.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 1200));
    // Include WAL sidecars so a backup taken pre-checkpoint still restores (belt + braces; graceful shutdown checkpoints on SIGTERM).
    const dbFiles = ["gitmyn.db", "gitmyn.db-wal", "gitmyn.db-shm"].filter((f) => fs.existsSync(path.join(dataDir, f)));
    execFileSync("tar", ["-czf", backupOut, "-C", dataDir, "repos", ...dbFiles], { stdio: "ignore" });
    const restoreDir = fs.mkdtempSync(path.join(os.tmpdir(), "gm-restore-"));
    execFileSync("tar", ["-xzf", backupOut, "-C", restoreDir]);
    const child2 = await boot(port, restoreDir);
    const restoredRepos = await api("GET", "/api/repos", null, { token: ownerToken });
    check("backup→restore: repos intact in fresh instance", restoredRepos.status === 200 && restoredRepos.json.repos.some((r) => r.name === "v12-private"), "status=" + restoredRepos.status + " " + JSON.stringify(restoredRepos.json).slice(0, 200));
    const restoredFile = await api("GET", "/api/repos/owner1/v12-private/file?ref=main&path=feature.txt", null, { token: ownerToken });
    check("backup→restore: merged file content intact", restoredFile.status === 200 && /feature work/.test(restoredFile.json.content));
    child2.kill("SIGTERM");

    /* JSON→SQLite migration: seed legacy JSON, boot, verify */
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), "gm-legacy-"));
    // craft minimal legacy DB by running V1.2 then deleting sqlite? Simpler: place a V1.1-shaped json and boot fresh server on that dir.
    // We generate real scrypt hashes using server db module in a child process would be complex; instead verify migrator via unit import below in-process.
    const { Db } = require("../db");
    const mdb = new Db(path.join(legacyDir, "gitmyn.db"));
    const mu = mdb.createUser({ name: "Legacy", username: "legacy1", email: "legacy@myn.local", password: "legacy-pass-123" });
    const lrepo = { id: "r_legacy", name: "legacy-repo", ownerId: mu.id, ownerUsername: "legacy1", description: "migrated", visibility: "private", license: "MIT", topics: [], defaultBranch: "main", starredBy: [], watchers: 1, members: [{ userId: mu.id, role: "owner" }], createdAt: Date.now(), updatedAt: Date.now() };
    mdb.createRepoRecord(lrepo);
    fs.writeFileSync(path.join(legacyDir, "gitmyn-db.json"), JSON.stringify({ users: [{ id: "u_old", username: "olduser", email: "old@myn.local", name: "Old", title: "Dev", hue: 1, pwSalt: mu.pwSalt, pwHash: mu.pwHash, createdAt: Date.now() }], sessions: [], tokens: [], repos: [{ ...lrepo, id: "r_old", name: "old-repo", ownerId: "u_old", ownerUsername: "olduser" }], issues: [], pulls: [], activity: [], audit: [] }));
    mdb.close();
    // remove sqlite files so importer runs on next boot
    for (const f of ["gitmyn.db", "gitmyn.db-wal", "gitmyn.db-shm"]) { try { fs.unlinkSync(path.join(legacyDir, f)); } catch {} }
    const mdb2 = new Db(path.join(legacyDir, "gitmyn.db"));
    check("legacy JSON imported into SQLite", !!mdb2.userByUsername("olduser") && !!mdb2.repoByOwnerName("olduser", "old-repo"));
    mdb2.close();

  } finally {
    try { child.kill("SIGTERM"); } catch {}
  }
  // child already stopped for backup checkpoint; restore child stopped after its checks
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} V1.2 checks passed`);
  console.log("RESULT_JSON:" + JSON.stringify({ timestamp: new Date().toISOString(), engine: "local", results }));
  process.exit(passed === results.length ? 0 : 1);
}
main().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
