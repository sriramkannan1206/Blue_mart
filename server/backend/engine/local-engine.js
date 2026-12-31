"use strict";
/**
 * LocalEngine — REAL Git engine for development/self-hosting on one box.
 *
 * Each GitMyn repository is a real bare Git repository on disk
 * (<dataDir>/repos/<owner>/<name>.git). All operations shell out to the
 * system `git` CLI with fixed argument arrays (no shell), and every path is
 * validated to stay inside dataDir (path-traversal protection).
 *
 * This engine is what the V1.1 integration tests exercise with the real
 * Git CLI (clone/commit/push/pull). ForgejoEngine (forgejo-engine.js)
 * implements the same interface against the Forgejo REST API for the
 * Docker deployment; swapping engines touches only this layer.
 */
const { execFile } = require("child_process");
const fs = require("fs");
const crypto = require("crypto");
function cryptoRandomToken() { return crypto.randomBytes(24).toString("hex"); }
const path = require("path");
const util = require("util");
const run = util.promisify(execFile);

function git(args, opts = {}) {
  return run("git", args, {
    cwd: opts.cwd,
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", ...(opts.env || {}) },
  }).then((r) => ({ stdout: r.stdout, stderr: r.stderr }));
}

class EngineError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,199}$/;
const HOOK_SRC = path.join(__dirname, "pre-receive.js");
const DEFAULT_MAX_FILE_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_REPO_BYTES = 500 * 1024 * 1024;

class LocalEngine {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.reposDir = path.join(dataDir, "repos");
    fs.mkdirSync(this.reposDir, { recursive: true });
    // V1.3: backfill hook+policy into pre-existing (V1.1/V1.2) bare repos.
    try {
      for (const owner of fs.readdirSync(this.reposDir, { withFileTypes: true })) {
        if (!owner.isDirectory()) continue;
        for (const repo of fs.readdirSync(path.join(this.reposDir, owner.name))) {
          const dir = path.join(this.reposDir, owner.name, repo);
          if (!fs.existsSync(path.join(dir, "HEAD"))) continue;
          if (!fs.existsSync(path.join(dir, "hooks", "pre-receive"))) this.installHook(dir);
        }
      }
    } catch {}
  }

  assertInside(p) {
    const base = path.resolve(this.reposDir);
    const resolved = path.resolve(p);
    if (resolved !== base && !resolved.startsWith(base + path.sep)) {
      throw new EngineError("TRAVERSAL", "Path escapes repository storage");
    }
    return resolved;
  }

  repoPath(owner, name) {
    if (!NAME_RE.test(owner) || !NAME_RE.test(name)) throw new EngineError("BAD_NAME", "Invalid owner or repository name");
    return this.assertInside(path.join(this.reposDir, owner, name + ".git"));
  }

  async exists(owner, name) { return fs.existsSync(this.repoPath(owner, name)); }

  async createRepo(owner, name, { defaultBranch = "main", readme = null, description = "" } = {}) {
    const dir = this.repoPath(owner, name);
    if (fs.existsSync(dir)) throw new EngineError("EXISTS", "Repository already exists on the engine");
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    await git(["init", "--bare", "--initial-branch=" + defaultBranch, dir]);
    // git-http-backend refuses receive-pack (push) unless explicitly enabled.
    await git(["-C", dir, "config", "http.receivepack", "true"]);
    await git(["-C", dir, "config", "http.uploadpack", "true"]);
    // V1.3: server-controlled pre-receive hook (immutable copy, read-only).
    this.installHook(dir);
    if (readme) { /* seeded below via direct local push — hook policy written after */ }
    if (readme) {
      const tmp = dir + ".seed-" + process.pid + "-" + Date.now();
      fs.mkdirSync(tmp, { recursive: true });
      await git(["init", "--initial-branch=" + defaultBranch, tmp]);
      fs.writeFileSync(path.join(tmp, "README.md"), readme);
      await git(["-C", tmp, "add", "README.md"]);
      await git(["-C", tmp, "-c", "user.name=GitMyn", "-c", "user.email=gitmyn@localhost", "commit", "-m", "Initial commit"]);
      // Engine-seeded initial commit: server-side local push (hook allows: policy not yet synced, and this is not a user push).
      await git(["-C", tmp, "push", dir, defaultBranch]);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    return { path: dir };
  }

  installHook(dir) {
    const hooksDir = path.join(dir, "hooks");
    fs.mkdirSync(hooksDir, { recursive: true });
    const dest = path.join(hooksDir, "pre-receive");
    fs.copyFileSync(HOOK_SRC, dest);
    try { fs.chmodSync(dest, 0o555); } catch {}
    // Default policy: protect default branch once set by server; server rewrites this file.
    this.writePolicy(dir, {});
  }
  writePolicy(dir, policy) {
    const file = path.join(dir, "gitmyn-policy.json");
    const doc = {
      protectedBranch: policy.protectedBranch || null,
      protectedPushers: policy.protectedPushers || [],
      denyForcePush: policy.denyForcePush !== false,
      maxFileBytes: policy.maxFileBytes || DEFAULT_MAX_FILE_BYTES,
      maxRepoBytes: policy.maxRepoBytes || DEFAULT_MAX_REPO_BYTES,
      bypassTokenHash: policy.bypassTokenHash || null,
      updatedAt: Date.now(),
    };
    // Server-owned writable (0600): the server is the only writer; push users
    // have no filesystem access to the bare repo. (Read-only 0444 here broke
    // subsequent server updates with EACCES — found by V1.3 tests.)
    try { fs.chmodSync(file, 0o600); } catch {}
    fs.writeFileSync(file, JSON.stringify(doc, null, 2));
    try { fs.chmodSync(file, 0o600); } catch {}
    return doc;
  }
  async setPolicy(owner, name, policy) {
    const dir = this.repoPath(owner, name);
    return this.writePolicy(dir, policy);
  }
  async quotaStatus(owner, name) {
    const dir = this.repoPath(owner, name);
    let bytes = 0;
    const walk = (d) => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) bytes += fs.statSync(p).size; } } catch {} };
    walk(path.join(dir, "objects"));
    let policy = {};
    try { policy = JSON.parse(fs.readFileSync(path.join(dir, "gitmyn-policy.json"), "utf8")); } catch {}
    return { bytes, maxRepoBytes: policy.maxRepoBytes || DEFAULT_MAX_REPO_BYTES, maxFileBytes: policy.maxFileBytes || DEFAULT_MAX_FILE_BYTES, protectedBranch: policy.protectedBranch || null };
  }

  async deleteRepo(owner, name) {
    const dir = this.repoPath(owner, name);
    if (!fs.existsSync(dir)) throw new EngineError("NOT_FOUND", "Repository not found on the engine");
    fs.rmSync(dir, { recursive: true, force: true });
  }

  async listBranches(owner, name) {
    const dir = this.repoPath(owner, name);
    const { stdout } = await git(["-C", dir, "branch", "--format=%(refname:short)|%(objectname)|%(HEAD)"]);
    if (!stdout.trim()) return [];
    return stdout.trim().split("\n").map((l) => {
      const [bname, sha, head] = l.split("|");
      return { name: bname, headSha: sha || null, isDefault: head === "*" };
    });
  }

  async defaultBranch(owner, name) {
    const branches = await this.listBranches(owner, name);
    const def = branches.find((b) => b.isDefault) || branches[0];
    return def ? def.name : "main";
  }

  async createBranch(owner, name, branchName, fromBranch) {
    if (!BRANCH_RE.test(branchName)) throw new EngineError("BAD_BRANCH", "Invalid branch name");
    const dir = this.repoPath(owner, name);
    await git(["-C", dir, "branch", branchName, fromBranch]);
  }

  async deleteBranch(owner, name, branchName) {
    if (!BRANCH_RE.test(branchName)) throw new EngineError("BAD_BRANCH", "Invalid branch name");
    const dir = this.repoPath(owner, name);
    await git(["-C", dir, "branch", "-D", branchName]);
  }

  async setDefaultBranch(owner, name, branchName) {
    const dir = this.repoPath(owner, name);
    await git(["-C", dir, "symbolic-ref", "HEAD", "refs/heads/" + branchName]);
  }

  async listTree(owner, name, ref, prefix = "") {
    const dir = this.repoPath(owner, name);
    let stdout;
    const p = prefix ? prefix.replace(/\/$/, "") + "/" : "";
    try {
      stdout = (await git(["-C", dir, "ls-tree", "-r", "-l", "-z", ref + ":" + p])).stdout;
    } catch (e) { return []; }
    const entries = stdout.split("\0").filter(Boolean).map((rec) => {
      const m = rec.match(/^(\d+) (\w+) ([0-9a-f]+)\s+(-|\d+)\t(.*)$/);
      if (!m) return null;
      return { type: m[2] === "tree" ? "dir" : "file", sha: m[3], size: m[4] === "-" ? null : Number(m[4]), path: p + m[5] };
    }).filter(Boolean);
    return entries;
  }

  async readFile(owner, name, ref, filePath) {
    if (filePath.includes("..") || filePath.startsWith("/")) throw new EngineError("TRAVERSAL", "Invalid file path");
    const dir = this.repoPath(owner, name);
    const { stdout } = await git(["-C", dir, "show", ref + ":" + filePath]);
    return stdout;
  }

  async listCommits(owner, name, ref, limit = 50) {
    const dir = this.repoPath(owner, name);
    const fmt = "%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s%x1f%b%x1e";
    let stdout;
    try { stdout = (await git(["-C", dir, "log", "--format=" + fmt, "-n", String(limit), ref])).stdout; }
    catch (e) { return []; }
    return stdout.split("\x1e").map((s) => s.trim()).filter(Boolean).map((rec) => {
      const [sha, parents, authorName, authorEmail, at, subject, body] = rec.split("\x1f");
      return {
        sha, parents: (parents || "").split(" ").filter(Boolean),
        authorName, authorEmail, timestamp: Number(at) * 1000,
        message: subject || "", body: (body || "").trim(),
      };
    });
  }

  async commitDiff(owner, name, sha) {
    const dir = this.repoPath(owner, name);
    const { stdout } = await git(["-C", dir, "show", "--format=", "--unified=3", sha]);
    return stdout;
  }

  async branchDiff(owner, name, base, head) {
    const dir = this.repoPath(owner, name);
    const { stdout } = await git(["-C", dir, "diff", "--unified=3", base + "..." + head]).catch(() => { throw new EngineError("NOT_FOUND", "Branches not found for comparison"); });
    // files changed
    let files = [];
    try { files = (await git(["-C", dir, "diff", "--name-status", base + "..." + head])).stdout.split("\n").filter(Boolean).map((l) => { const [status, ...rest] = l.split("\t"); return { status, path: rest.join("\t") }; }); } catch {}
    return { diff: stdout, files };
  }
  async mergeBase(owner, name, base, head) {
    const dir = this.repoPath(owner, name);
    try { return (await git(["-C", dir, "merge-base", base, head])).stdout.trim(); } catch { return null; }
  }
  async canMerge(owner, name, base, head) {
    const dir = this.repoPath(owner, name);
    // merge-tree (git >=2.38 writes tree or conflicts to stdout; exit 1 = conflicts)
    try {
      const r = await git(["-C", dir, "merge-tree", "--write-tree", base, head]);
      return { mergeable: true, conflicts: [] };
    } catch (e) {
      const out = ((e.stdout || "") + (e.stderr || "")).toString();
      const conflicts = out.split("\n").filter((l) => /CONFLICT|changed in both/i.test(l)).slice(0, 20);
      return { mergeable: false, conflicts: conflicts.length ? conflicts : ["merge-tree reported conflicts"] };
    }
  }
  async mergeBranch(owner, name, base, head, message) {
    const dir = this.repoPath(owner, name);
    const tmp = dir + ".merge-" + process.pid + "-" + Date.now();
    try {
      fs.mkdirSync(tmp, { recursive: true });
      await git(["clone", dir, tmp]);
      await git(["-C", tmp, "fetch", "origin"]);
      await git(["-C", tmp, "config", "user.name", "GitMyn"]);
      await git(["-C", tmp, "config", "user.email", "gitmyn@localhost"]);
      await git(["-C", tmp, "checkout", "-B", base, "origin/" + base]);
      await git(["-C", tmp, "merge", "--no-ff", "-m", message || ("Merge " + head + " into " + base), "origin/" + head]);
      // Approved API merge: server-minted one-time bypass token (env only, never pushed to users).
      const bypass = cryptoRandomToken();
      const policyFile = path.join(dir, "gitmyn-policy.json");
      let policy = {};
      try { policy = JSON.parse(fs.readFileSync(policyFile, "utf8")); } catch {}
      policy.bypassTokenHash = require("crypto").createHash("sha256").update(bypass).digest("hex");
      fs.writeFileSync(policyFile, JSON.stringify(policy, null, 2));
      try {
        await git(["-C", tmp, "push", "origin", base], { env: { GITMYN_HOOK_BYPASS: bypass, GITMYN_PUSHER: "gitmyn-merge-service" } });
      } finally {
        policy.bypassTokenHash = null;
        fs.writeFileSync(policyFile, JSON.stringify(policy, null, 2));
      }
      const sha = (await git(["-C", tmp, "rev-parse", "HEAD"])).stdout.trim();
      return { merged: true, sha };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  async searchCode(owner, name, ref, query) {
    const dir = this.repoPath(owner, name);
    try {
      const { stdout } = await git(["-C", dir, "grep", "-n", "-i", "-e", query, ref]);
      return stdout.split("\n").filter(Boolean).slice(0, 100).map((l) => { const i1 = l.indexOf(":"); const i2 = l.indexOf(":", i1 + 1); return { path: l.slice(0, i1), line: Number(l.slice(i1 + 1, i2)) || null, text: l.slice(i2 + 1).slice(0, 300) }; });
    } catch { return []; }
  }

  /** URL/path the Git HTTP smart protocol handler should serve for this repo. */
  httpPath(owner, name) { return this.repoPath(owner, name); }
}

LocalEngine.EngineError = EngineError;
module.exports = { LocalEngine, EngineError, NAME_RE, BRANCH_RE };
