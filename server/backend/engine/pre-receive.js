#!/usr/bin/env node
"use strict";
/**
 * GitMyn server-controlled pre-receive hook (installed into every bare repo
 * by LocalEngine; identical immutable copy from server/backend/engine/).
 *
 * Policy is read from a per-repo JSON file `gitmyn-policy.json` next to the
 * hook — written ONLY by the GitMyn server (never by push users). The hook
 * itself lives at <repo>/hooks/pre-receive and is chmod 555 root/server-owned;
 * push users never get shell access to the bare repo, so they cannot edit it.
 *
 * Enforces, BEFORE any ref is updated:
 *  - protected branch: direct pushes denied unless pusher is in
 *    `protectedPushers` (used internally for approved API merges via a
 *    one-time bypass token injected in the environment, see below)
 *  - force pushes (non-fast-forward to protected OR any branch when
 *    `denyForcePush` is set) denied
 *  - protected-branch deletion denied
 *  - secret scan of every new commit's added lines (deterministic patterns)
 *  - sensitive files denied (.env, *.pem/key, credentials, id_rsa…)
 *  - large-file + repo-size quotas (`maxFileBytes`, `maxRepoBytes`)
 *  - multi-commit pushes: every commit in the range is scanned
 *
 * Bypass: the GitMyn server sets GITMYN_HOOK_BYPASS=<token> only for its own
 * internal merge pushes, where <token> matches policy.bypassTokenHash (sha256).
 * Ordinary users cannot set server env vars.
 *
 * Exit 0 = allow, exit 1 = reject (message on stderr reaches the pusher).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const ZERO = "0".repeat(40);
const repoDir = process.cwd();
const policyPath = path.join(repoDir, "gitmyn-policy.json");
let policy = {};
try { policy = JSON.parse(fs.readFileSync(policyPath, "utf8")); } catch {}

function deny(msg) { console.error("[gitmyn-hook] REJECTED: " + msg); process.exit(1); }
function sha256(s) { return crypto.createHash("sha256").update(s).digest("hex"); }

const bypass = process.env.GITMYN_HOOK_BYPASS || "";
const bypassOk = !!(bypass && policy.bypassTokenHash && sha256(bypass) === policy.bypassTokenHash);

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/,
  /\bgm_pat_[0-9a-f]{32,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i,
  /\bBearer\s+[A-Za-z0-9._-]{20,}\b/,
];
const SENSITIVE_FILE = /(^|\/)(\.env(\..*)?|.*\.(pem|key|p12|keystore|jks)|credentials(\.json)?|id_rsa|id_ed25519|service-account.*\.json)$/i;

function git(args, opts = {}) {
  return execFileSync("git", args, { cwd: repoDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
}
function isAncestor(a, b) { try { execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd: repoDir, stdio: "ignore" }); return true; } catch { return false; } }

function scanRange(oldSha, newSha) {
  let commits = [];
  if (oldSha === ZERO) {
    try { commits = git(["rev-list", newSha]).split("\n").filter(Boolean); } catch { commits = [newSha]; }
  } else {
    try { commits = git(["rev-list", oldSha + ".." + newSha]).split("\n").filter(Boolean); } catch { commits = [newSha]; }
  }
  for (const sha of commits) {
    let files = [];
    try { files = git(["diff-tree", "--no-commit-id", "--name-only", "-r", sha]).split("\n").filter(Boolean); } catch {}
    for (const f of files) {
      if (SENSITIVE_FILE.test(f)) deny(`sensitive file '${f}' must not be committed (scan it out, rotate any exposed secret)`);
    }
    let diff = "";
    try { diff = git(["show", "--format=", "--unified=0", sha]); } catch {}
    for (const line of diff.split("\n")) {
      if (!line.startsWith("+") || line.startsWith("+++")) continue;
      const content = line.slice(1);
      for (const re of SECRET_PATTERNS) if (re.test(content)) deny(`possible credential in commit ${sha.slice(0, 12)} (pattern ${re.source.slice(0, 30)}…). Remove it and rotate the secret.`);
    }
    // per-file size quota — only files CHANGED in this commit (a pre-existing
    // large file must not retroactively block unrelated pushes).
    try {
      const changed = git(["diff-tree", "--no-commit-id", "--name-only", "-r", sha]).split("\n").filter(Boolean);
      const listing = git(["ls-tree", "-r", "-l", sha]);
      for (const l of listing.split("\n")) {
        const m = l.match(/^\d+ \w+ [0-9a-f]+\s+(\d+|-)\t(.+)$/);
        if (m && m[1] !== "-" && changed.includes(m[2]) && policy.maxFileBytes && Number(m[1]) > policy.maxFileBytes) deny(`file '${m[2]}' exceeds max size ${policy.maxFileBytes} bytes (quota)`);
      }
    } catch (e) { if (e && e.status === 1) throw e; if (String((e && e.message) || "").includes("REJECTED")) throw e; }
  }
}

function repoSizeBytes() {
  let total = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) total += fs.statSync(p).size; } };
  try { walk(path.join(repoDir, "objects")); } catch {}
  return total;
}

function main() {
  if (process.env.GITMYN_HOOK_DEBUG) console.error("[gitmyn-hook] policy=", JSON.stringify(policy), "pusher=", process.env.GITMYN_PUSHER || "");
  const input = fs.readFileSync(0, "utf8");
  const lines = input.split("\n").filter(Boolean);
  const protectedBranch = policy.protectedBranch || null;
  const protectedPushers = Array.isArray(policy.protectedPushers) ? policy.protectedPushers : [];
  const pusher = process.env.GITMYN_PUSHER || "";
  const pusherAllowed = protectedPushers.includes(pusher);

  for (const line of lines) {
    const [oldSha, newSha, ref] = line.split(" ");
    if (!ref || !ref.startsWith("refs/heads/")) continue;
    const branch = ref.slice("refs/heads/".length);
    const isProtected = protectedBranch && branch === protectedBranch;
    const isDelete = newSha === ZERO;

    if (isProtected) {
      if (isDelete) deny(`protected branch '${branch}' cannot be deleted`);
      if (!bypassOk && !pusherAllowed) deny(`direct pushes to protected branch '${branch}' are denied — open a pull request and merge it`);
    }
    if (isDelete) {
      if (oldSha !== ZERO && branch === protectedBranch) deny(`protected branch '${branch}' cannot be deleted`);
      continue;
    }
    // force-push = new value is not a descendant of old value
    if (oldSha !== ZERO && !isAncestor(oldSha, newSha)) {
      if (isProtected && !bypassOk) deny(`force push to protected branch '${branch}' denied`);
      if (policy.denyForcePush && !bypassOk) deny(`force push to '${branch}' denied by repository policy`);
    }
    scanRange(oldSha, newSha);
    if (policy.maxRepoBytes && repoSizeBytes() > policy.maxRepoBytes) deny(`repository storage quota exceeded (${policy.maxRepoBytes} bytes)`);
  }
  process.exit(0);
}
try { main(); } catch (e) { if (e && e.status === 1) throw e; console.error("[gitmyn-hook] error: " + (e && e.message || e)); process.exit(1); }
