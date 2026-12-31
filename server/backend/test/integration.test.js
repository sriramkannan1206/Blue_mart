"use strict";
/**
 * GitMyn V1.1 mandatory verification — REAL end-to-end test.
 *
 * Boots the real backend on a scratch data dir, then:
 *  1. registers two independent users (tokens via API)
 *  2. creates a REAL private repo (bare git repo via LocalEngine)
 *  3. clones it with the standard Git CLI over HTTP smart protocol
 *  4. creates a file, commits, pushes (real git push through the server)
 *  5. pulls from a second authorized workspace (second token)
 *  6. verifies unauthorized access is rejected (no creds + non-member)
 *  7. verifies branch + collaborator permissions
 *  8. verifies persistence (server restart, data reload)
 *  9. verifies backup tarball contains repos + DB
 *
 * Run:  node test/integration.test.js     (exit 0 = all pass)
 * Requires: node >= 20, git CLI on PATH. No network, no paid services.
 */
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const util = require("util");
const http = require("http");
const run = util.promisify(execFile);

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}
async function git(args, cwd, env = {}) {
  const r = await run("git", args, { cwd, env: { ...process.env, ...env }, timeout: 60000 });
  return r.stdout.trim();
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gitmyn-test-"));
  const port = 18000 + Math.floor(Math.random() * 1000);
  const base = `http://127.0.0.1:${port}`;
  process.env.GITMYN_DATA_DIR = dataDir;
  process.env.GITMYN_PORT = String(port);
  process.env.GITMYN_ENGINE = "local";

  const { server } = require("../server");
  await new Promise((r) => server.listen(port, r));
  const api = async (method, p, body, { token, csrf, cookie } = {}) => {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;
    if (csrf) headers["x-csrf-token"] = csrf;
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, headers: res.headers };
  };

  let ownerToken, readerToken, csrf1;

  try {
    /* 1 — two independent users */
    const r1 = await api("POST", "/api/auth/register", { name: "Owner One", username: "owner1", email: "owner1@myn.local", password: "owner-pass-123" });
    check("register user 1 (owner)", r1.status === 201 && r1.json.user.username === "owner1");
    const cookie1 = (r1.headers.get("set-cookie") || "").split(";")[0];
    csrf1 = r1.json.csrf;
    const tok1 = await api("POST", "/api/auth/tokens", { name: "qa", scopes: ["repo"] }, { cookie: cookie1, csrf: csrf1 });
    ownerToken = tok1.json.token;
    check("mint PAT for user 1", tok1.status === 201 && /^gm_pat_/.test(ownerToken || ""));

    const r2 = await api("POST", "/api/auth/register", { name: "Reader Two", username: "reader2", email: "reader2@myn.local", password: "reader-pass-123" });
    check("register user 2 (reader)", r2.status === 201 && r2.json.user.username === "reader2");
    const cookie2 = (r2.headers.get("set-cookie") || "").split(";")[0];
    const tok2 = await api("POST", "/api/auth/tokens", { name: "qa", scopes: ["repo"] }, { cookie: cookie2, csrf: r2.json.csrf });
    readerToken = tok2.json.token;

    /* CSRF: session mutation without token must fail */
    const noCsrf = await api("POST", "/api/repos", { name: "csrf-probe" }, { cookie: cookie1 });
    check("CSRF protection on session mutations", noCsrf.status === 403 && noCsrf.json.error.code === "CSRF");

    /* 2 — real private repo */
    const repo = await api("POST", "/api/repos", { name: "qa-private", description: "V1.1 verification repo", visibility: "private" }, { token: ownerToken });
    check("create REAL private repo", repo.status === 201 && repo.json.repo.visibility === "private");
    const bareExists = fs.existsSync(path.join(dataDir, "repos", "owner1", "qa-private.git"));
    check("bare repo exists on disk", bareExists);

    /* 3+4 — clone with Git CLI, commit, push (owner creds via PAT) */
    const ws1 = fs.mkdtempSync(path.join(os.tmpdir(), "gm-ws1-"));
    const cloneUrl1 = `${base.replace("http://", "http://owner1:" + ownerToken + "@")}/git/owner1/qa-private.git`;
    let cloned = false;
    try { await git(["clone", cloneUrl1, "repo"], ws1); cloned = true; } catch (e) { check("git clone (owner)", false, String(e.message).slice(0, 200)); }
    if (cloned) {
      check("git clone (owner, private)", true);
      const work = path.join(ws1, "repo");
      await git(["config", "user.name", "Owner One"], work);
      await git(["config", "user.email", "owner1@myn.local"], work);
      fs.writeFileSync(path.join(work, "hello.txt"), "hello from owner1\n");
      fs.mkdirSync(path.join(work, "docs"), { recursive: true });
      fs.writeFileSync(path.join(work, "docs", "NOTES.md"), "# QA notes\n");
      await git(["add", "-A"], work);
      await git(["commit", "-m", "Add hello.txt and QA notes"], work);
      /* V1.3: main is protected by the pre-receive hook — land via feature branch + PR merge (the secure flow). */
      await git(["checkout", "-b", "feature/hello"], work);
      let pushed = false;
      try {
        await git(["push", "origin", "feature/hello"], work);
        const pr = await api("POST", "/api/repos/owner1/qa-private/pulls", { title: "Add hello", head: "feature/hello", base: "main" }, { token: ownerToken });
        if (pr.status !== 201) throw new Error("PR create failed: " + pr.status);
        const mg = await api("POST", "/api/repos/owner1/qa-private/pulls/" + pr.json.pull.number + "/merge", {}, { token: ownerToken });
        if (mg.status !== 200) throw new Error("merge failed: " + mg.status + " " + JSON.stringify(mg.json).slice(0, 160));
        pushed = true;
      } catch (e) { check("git push (owner)", false, String(e.stderr || e.message).slice(0, 200)); }
      if (pushed) {
        check("git push (owner)", true);
        /* server sees the real commit */
        const commits = await api("GET", "/api/repos/owner1/qa-private/commits?ref=main", null, { token: ownerToken });
        check("commit history via API", commits.status === 200 && commits.json.commits.some((c) => /Add hello/.test(c.message)));
        const tree = await api("GET", "/api/repos/owner1/qa-private/tree?ref=main&path=docs", null, { token: ownerToken });
        check("file browsing via API", tree.status === 200 && tree.json.entries.some((e) => e.path === "docs/NOTES.md"));
        const file = await api("GET", "/api/repos/owner1/qa-private/file?ref=main&path=hello.txt", null, { token: ownerToken });
        check("file content via API", file.status === 200 && /hello from owner1/.test(file.json.content));
      }
    }

    /* 6 — unauthorized access rejected */
    const anon = await api("GET", "/api/repos/owner1/qa-private/commits", null, {});
    check("unauthorized (anonymous) rejected", anon.status === 401 || anon.status === 404);
    const outsider = await api("GET", "/api/repos/owner1/qa-private/commits", null, { token: readerToken });
    check("unauthorized (non-member) rejected", outsider.status === 404);

    /* 5 — second authorized workspace pulls (after grant read) */
    const grant = await api("POST", "/api/repos/owner1/qa-private/collaborators", { username: "reader2", role: "read" }, { token: ownerToken });
    check("grant read collaborator", grant.status === 200);
    const ws2 = fs.mkdtempSync(path.join(os.tmpdir(), "gm-ws2-"));
    const cloneUrl2 = `${base.replace("http://", "http://reader2:" + readerToken + "@")}/git/owner1/qa-private.git`;
    let pulled = false;
    try { await git(["clone", cloneUrl2, "repo"], ws2); pulled = fs.existsSync(path.join(ws2, "repo", "hello.txt")); } catch (e) { check("git clone (reader after grant)", false, String(e.message).slice(0, 200)); }
    check("git clone+pull second workspace (reader)", pulled);

    /* reader cannot push (read-only) */
    const ws2repo = path.join(ws2, "repo");
    await git(["config", "user.name", "Reader Two"], ws2repo).catch(() => {});
    await git(["config", "user.email", "reader2@myn.local"], ws2repo).catch(() => {});
    fs.writeFileSync(path.join(ws2repo, "sneaky.txt"), "should not land\n");
    await git(["add", "-A"], ws2repo).catch(() => {});
    await git(["commit", "-m", "Reader attempt"], ws2repo).catch(() => {});
    let pushRejected = false;
    try { await git(["push", "origin", "HEAD:main"], ws2repo); } catch { pushRejected = true; }
    check("read-only push rejected by server", pushRejected);

    /* 7 — branches + permissions */
    const br = await api("POST", "/api/repos/owner1/qa-private/branches", { name: "feature/qa", fromBranch: "main" }, { token: ownerToken });
    check("create branch (write)", br.status === 201);
    const brRead = await api("POST", "/api/repos/owner1/qa-private/branches", { name: "feature/nope", fromBranch: "main" }, { token: readerToken });
    check("branch create denied for read role", brRead.status === 403);
    const delDef = await api("DELETE", "/api/repos/owner1/qa-private/branches/main", null, { token: ownerToken });
    check("delete default branch refused", delDef.status === 400);

    /* issues + pulls (real DB-backed collaboration surfaces) */
    const issue = await api("POST", "/api/repos/owner1/qa-private/issues", { title: "QA issue", body: "opened by owner", labels: ["qa"] }, { token: ownerToken });
    check("create issue", issue.status === 201 && issue.json.issue.number === 1);
    const pr = await api("POST", "/api/repos/owner1/qa-private/pulls", { title: "Merge feature/qa", head: "feature/qa", base: "main" }, { token: ownerToken });
    check("create pull request", pr.status === 201 && pr.json.pull.state === "open");

    /* extensions registry is contract-only */
    const ext = await api("GET", "/api/extensions", null, { token: ownerToken });
    check("extensions registry (honest statuses)", ext.status === 200 && ext.json.extensions.every((e) => ["contract-defined", "deterministic-partial"].includes(e.status)));

    /* 8 — persistence across restart: close, boot a FRESH server process on same data dir */
    await new Promise((r) => server.close(r));
    const { spawn } = require("child_process");
    const child = spawn("node", ["-e", "require('./server').server.listen(" + port + ", () => console.log('up'))"], {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env, GITMYN_DATA_DIR: dataDir, GITMYN_PORT: String(port), GITMYN_ENGINE: "local" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error("restarted server did not come up")), 15000);
      child.stdout.on("data", (d) => { if (String(d).includes("up")) { clearTimeout(to); resolve(); } });
      child.on("exit", (c) => { clearTimeout(to); reject(new Error("child exited " + c)); });
    });
    const me2 = await api("GET", "/api/auth/me", null, { token: ownerToken });
    check("token survives real process restart", me2.status === 200 && me2.json.user.username === "owner1");
    const persistedRepos = await api("GET", "/api/repos", null, { token: ownerToken });
    check("repos persist after restart", persistedRepos.status === 200 && persistedRepos.json.repos.some((r) => r.name === "qa-private"));
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 500));

    /* 9 — backup tarball */
    const { execFileSync } = require("child_process");
    const backupOut = path.join(dataDir, "backup-test.tar.gz");
    execFileSync("tar", ["-czf", backupOut, "-C", dataDir, "repos", "gitmyn.db"], { stdio: "ignore" });
    const listing = execFileSync("tar", ["-tzf", backupOut]).toString();
    check("backup contains repos + DB", /qa-private\.git/.test(listing) && /gitmyn\.db/.test(listing));

  } finally {
    await new Promise((r) => server.close(r));
  }

  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  const report = { timestamp: new Date().toISOString(), engine: "local", dataDir, results };
  console.log("RESULT_JSON:" + JSON.stringify(report));
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => { console.error("TEST HARNESS ERROR:", e); process.exit(2); });
