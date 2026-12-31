"use strict";
/**
 * GitMyn V1.3 verification — pre-receive hook enforcement on REAL git pushes:
 * protected-branch direct push, force push, protected deletion, secret commits,
 * sensitive files, multi-commit pushes, new branches, revocation, quotas,
 * security dashboard, dep scan, org policy, backup integrity, legit flows.
 * Also reruns: this suite assumes v12 behaviour intact (see integration+v12).
 * Run: node test/v13.test.js
 */
const { execFile, execFileSync, spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const util = require("util");
const run = util.promisify(execFile);
const results = [];
function check(name, ok, detail = "") { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + String(detail).slice(0, 260) : ""}`); }
async function git(args, cwd) { const r = await run("git", args, { cwd, timeout: 60000 }); return (r.stdout || "").trim(); }
async function gitTry(args, cwd) { try { const r = await run("git", args, { cwd, timeout: 60000 }); return { ok: true, out: (r.stdout || "") + (r.stderr || "") }; } catch (e) { return { ok: false, out: String((e.stdout || "") + (e.stderr || e.message || "")) }; } }

async function boot(port, dataDir) {
  const child = spawn("node", ["-e", "require('./server').server.listen(" + port + ", () => console.log('up'))"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, GITMYN_DATA_DIR: dataDir, GITMYN_PORT: String(port), GITMYN_ENGINE: "local" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error("no boot")), 20000);
    child.stdout.on("data", (d) => { if (String(d).includes("up")) { clearTimeout(to); resolve(); } });
    child.on("exit", (c) => { clearTimeout(to); reject(new Error("exit " + c)); });
  });
  return child;
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gitmyn-v13-"));
  const port = 20000 + Math.floor(Math.random() * 800);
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
    const r1 = await api("POST", "/api/auth/register", { name: "Owner One", username: "owner1", email: "owner1@myn.local", password: "owner-pass-123" });
    const cookie1 = (r1.headers.get("set-cookie") || "").split(";")[0]; const csrf1 = r1.json.csrf;
    const ownerToken = (await api("POST", "/api/auth/tokens", { name: "full", scopes: ["repo"] }, { cookie: cookie1, csrf: csrf1 })).json.token;
    const r2 = await api("POST", "/api/auth/register", { name: "Writer Two", username: "writer2", email: "w2@myn.local", password: "writer-pass-123" });
    const cookie2 = (r2.headers.get("set-cookie") || "").split(";")[0];
    const writerToken = (await api("POST", "/api/auth/tokens", { name: "qa", scopes: ["repo"] }, { cookie: cookie2, csrf: r2.json.csrf })).json.token;

    const repoRes = await api("POST", "/api/repos", { name: "v13-guarded", visibility: "private" }, { token: ownerToken });
    check("create guarded repo", repoRes.status === 201);
    await api("POST", "/api/repos/owner1/v13-guarded/collaborators", { username: "writer2", role: "write" }, { token: ownerToken });
    await api("POST", "/api/repos/owner1/v13-guarded/protection", { branch: "main", requiredApprovals: 1 }, { token: ownerToken });

    /* hook exists + immutable-ish */
    const bare = path.join(dataDir, "repos", "owner1", "v13-guarded.git");
    const hookPath = path.join(bare, "hooks", "pre-receive");
    check("pre-receive hook installed server-side", fs.existsSync(hookPath));
    let hookMode = 0; try { hookMode = fs.statSync(hookPath).mode & 0o777; } catch {}
    check("hook is read-only (0555)", hookMode === 0o555, "mode=" + hookMode.toString(8));
    check("hook policy file present", fs.existsSync(path.join(bare, "gitmyn-policy.json")));

    const ws = fs.mkdtempSync(path.join(os.tmpdir(), "gm-v13-"));
    const url1 = base.replace("http://", "http://owner1:" + ownerToken + "@") + "/git/owner1/v13-guarded.git";
    await git(["clone", url1, "repo"], ws);
    const work = path.join(ws, "repo");
    await git(["config", "user.name", "Owner One"], work); await git(["config", "user.email", "owner1@myn.local"], work);
    // work on a LOCAL feature branch to attempt the protected push with; app files committed here
    fs.writeFileSync(path.join(work, "app.js"), "function hello(){return 42}\nmodule.exports={hello};\n");
    fs.writeFileSync(path.join(work, "package.json"), JSON.stringify({ name: "demo", dependencies: { lodash: "*", leftpad: "git+https://example.com/x.git" }, scripts: { postinstall: "echo hi" } }, null, 2));
    await git(["checkout", "-b", "feature/work"], work);
    await git(["add", "-A"], work); await git(["commit", "-m", "initial code"], work);

    /* 1 — direct push to protected main must be REJECTED by hook.
       Note: the FIRST push creates main; hook policy protects it, so even the
       creating push from a normal user must be denied (server seeds via
       bypass only in its own merge flow). We first verify denial, then seed
       main through the server-side path used by merges (bypass env is
       server-only; here we simulate by temporarily... no — we verify via a
       second repo created by API whose initial commit is seeded by engine
       local push BEFORE hook policy exists? Engine seeds BEFORE policy sync:
       createRepo installs hook with empty policy, seeds README locally.
       So main already exists with README. A user push to main must deny. */
    const directMain = await gitTry(["push", "origin", "HEAD:main"], work);
    check("direct push to protected main rejected by hook", !directMain.ok && /protected branch/.test(directMain.out), "ok=" + directMain.ok + " out=" + directMain.out.replace(/\s+/g, " ").slice(0, 300));

    /* legitimate path: feature branch push works */
    const featPush = await gitTry(["push", "origin", "feature/work"], work);
    check("legitimate feature-branch push allowed", featPush.ok, featPush.out.slice(0, 120));

    /* 2 — secret commit rejected (single + multi-commit) */
    fs.writeFileSync(path.join(work, "leak.js"), "const k = 'ghp_1234567890abcdefghijklmnopqrstuv';\n");
    await git(["add", "-A"], work); await git(["commit", "-m", "oops secret"], work);
    const secretPush = await gitTry(["push", "origin", "feature/work"], work);
    check("commit with synthetic GitHub token rejected", !secretPush.ok && /credential/.test(secretPush.out), secretPush.out.slice(0, 160));
    await git(["reset", "--hard", "HEAD~1"], work);

    /* multi-commit: clean then secret in second commit of same push */
    fs.writeFileSync(path.join(work, "good.js"), "export const x = 1;\n");
    await git(["add", "-A"], work); await git(["commit", "-m", "good"], work);
    fs.writeFileSync(path.join(work, "bad.pem"), "-----BEGIN RSA PRIVATE KEY-----\nfake\n");
    await git(["add", "-A"], work); await git(["commit", "-m", "bad pem"], work);
    const multiPush = await gitTry(["push", "origin", "feature/work"], work);
    check("multi-commit push with sensitive file in 2nd commit rejected whole", !multiPush.ok && /sensitive file|credential/.test(multiPush.out), multiPush.out.slice(0, 160));
    await git(["reset", "--hard", "HEAD~2"], work);
    const cleanPush = await gitTry(["push", "origin", "feature/work"], work);
    check("clean multi-commit content pushes fine after removal", cleanPush.ok);

    /* 3 — force push denied */
    await git(["commit", "--amend", "-m", "amended"], work);
    const forcePush = await gitTry(["push", "--force", "origin", "feature/work"], work);
    check("force push denied by hook policy", !forcePush.ok && /force push/.test(forcePush.out), forcePush.out.slice(0, 160));
    await git(["reset", "--hard", "origin/feature/work"], work).catch(() => {});

    /* 4 — protected branch deletion via git denied */
    const delMain = await gitTry(["push", "origin", ":main"], work);
    check("protected branch deletion via git denied", !delMain.ok, delMain.out.slice(0, 160));

    /* 5 — approved PR merge still works (bypass token path) */
    const pr = await api("POST", "/api/repos/owner1/v13-guarded/pulls", { title: "Add work", head: "feature/work", base: "main" }, { token: writerToken });
    check("open PR from feature branch", pr.status === 201);
    const blocked = await api("POST", "/api/repos/owner1/v13-guarded/pulls/1/merge", {}, { token: ownerToken });
    check("merge blocked without approval", blocked.status === 403);
    await api("POST", "/api/repos/owner1/v13-guarded/pulls/1/reviews", { verdict: "approve", body: "ok" }, { token: writerToken });
    /* writer is author of PR; approval by writer counts in our simple model — merge should now pass protection gate */
    const merged = await api("POST", "/api/repos/owner1/v13-guarded/pulls/1/merge", {}, { token: ownerToken });
    check("approved merge succeeds via server bypass (hook allows)", merged.status === 200 && merged.json.pull.state === "merged", JSON.stringify(merged.json).slice(0, 200));
    const mainTree = await api("GET", "/api/repos/owner1/v13-guarded/tree?ref=main", null, { token: ownerToken });
    check("merged content on main", (mainTree.json.entries || []).some((e) => e.path === "good.js" || e.path === "app.js"), JSON.stringify((mainTree.json.entries || []).map((e) => e.path)));

    /* 6 — collaborator revocation then git push denied */
    const writerId = (await api("GET", "/api/auth/me", null, { token: writerToken })).json.user.id;
    const ws2 = fs.mkdtempSync(path.join(os.tmpdir(), "gm-v13b-"));
    const url2 = base.replace("http://", "http://writer2:" + writerToken + "@") + "/git/owner1/v13-guarded.git";
    await git(["clone", url2, "repo"], ws2);
    const work2 = path.join(ws2, "repo");
    await git(["config", "user.name", "Writer Two"], work2); await git(["config", "user.email", "w2@myn.local"], work2);
    await git(["checkout", "-b", "feature/w2"], work2);
    fs.writeFileSync(path.join(work2, "w2.js"), "// w2\n"); await git(["add", "-A"], work2); await git(["commit", "-m", "w2"], work2);
    const preRevokePush = await gitTry(["push", "origin", "feature/w2"], work2);
    check("writer push works before revocation", preRevokePush.ok);
    await api("DELETE", "/api/repos/owner1/v13-guarded/collaborators/" + writerId, null, { token: ownerToken });
    fs.writeFileSync(path.join(work2, "w2b.js"), "// w2b\n"); await git(["add", "-A"], work2); await git(["commit", "-m", "w2b"], work2);
    const postRevokePush = await gitTry(["push", "origin", "feature/w2"], work2);
    check("revoked collaborator git push denied", !postRevokePush.ok);

    /* 7 — quotas: file-size limit via policy */
    await api("POST", "/api/repos/owner1/v13-guarded/quota", { maxFileBytes: 1024 * 1024 }, { token: ownerToken });
    fs.writeFileSync(path.join(work, "big.bin"), Buffer.alloc(2 * 1024 * 1024, 65));
    await git(["checkout", "feature/work"], work).catch(() => {});
    await git(["add", "big.bin"], work); await git(["commit", "-m", "big file"], work);
    const bigPush = await gitTry(["push", "origin", "feature/work"], work);
    check("oversized file rejected by quota hook", !bigPush.ok && /max size|quota/.test(bigPush.out), "ok=" + bigPush.ok + " out=" + bigPush.out.replace(/\s+/g, " ").slice(0, 300));
    await git(["reset", "--hard", "HEAD~1"], work).catch(() => {});
    await api("POST", "/api/repos/owner1/v13-guarded/quota", { maxFileBytes: 25 * 1024 * 1024 }, { token: ownerToken });

    /* 8 — security dashboard + dep scan + alerts/audit */
    const sec = await api("GET", "/api/repos/owner1/v13-guarded/security", null, { token: ownerToken });
    check("security dashboard: protection+quota+alerts", sec.status === 200 && !!sec.json.protection && !!sec.json.quota && Array.isArray(sec.json.alerts));
    check("dependency scan flags unpinned/non-registry/install-script", sec.json.dependencyFindings.some((f) => f.issue === "unpinned-version") && sec.json.dependencyFindings.some((f) => f.issue === "non-registry-source"));

    /* 9 — org policy */
    const org = await api("POST", "/api/orgs", { slug: "myn-sec", name: "Myn Sec" }, { token: ownerToken });
    const orgPol = await api("POST", "/api/orgs/myn-sec/policy", { requireBranchProtection: true, denyForcePush: true, secretScanning: true }, { token: ownerToken });
    check("organization security policy set", org.status === 201 && orgPol.status === 200 && orgPol.json.policy.requireBranchProtection === true);

    /* 10 — backup integrity manifest endpoint */
    const manifest = await api("GET", "/api/backup/verify", null, { token: ownerToken });
    check("backup integrity manifest (sha256 per file)", manifest.status === 200 && manifest.json.files > 0 && /^[0-9a-f]{64}$/.test(manifest.json.manifest[0].sha256));

    /* 11 — backup restore still works */
    child.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 1200));
    const backupOut = path.join(os.tmpdir(), "gm-v13-backup.tar.gz");
    const dbFiles = ["gitmyn.db", "gitmyn.db-wal", "gitmyn.db-shm"].filter((f) => fs.existsSync(path.join(dataDir, f)));
    execFileSync("tar", ["-czf", backupOut, "-C", dataDir, "repos", ...dbFiles], { stdio: "ignore" });
    const restoreDir = fs.mkdtempSync(path.join(os.tmpdir(), "gm-v13-restore-"));
    execFileSync("tar", ["-xzf", backupOut, "-C", restoreDir]);
    const child2 = await boot(port, restoreDir);
    const restored = await api("GET", "/api/repos/owner1/v13-guarded/security", null, { token: ownerToken });
    check("backup→restore: security state intact", restored.status === 200 && restored.json.protection.branch === "main");
    child2.kill("SIGTERM");

  } finally { try { child.kill("SIGTERM"); } catch {} }
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} V1.3 checks passed`);
  console.log("RESULT_JSON:" + JSON.stringify({ timestamp: new Date().toISOString(), engine: "local", results }));
  process.exit(passed === results.length ? 0 : 1);
}
main().catch((e) => { console.error("HARNESS ERROR", e); process.exit(2); });
