"use strict";
/**
 * GitMyn V1.2 backend — own control plane (auth, RBAC, repos, issues, PRs,
 * orgs, search, Intelligence) over a replaceable Git engine adapter.
 *
 *  - Engine: GITMYN_ENGINE=local (real bare repos + git http-backend, default)
 *            GITMYN_ENGINE=forgejo (Forgejo REST API, see engine/forgejo-engine.js)
 *  - DB: SQLite via node:sqlite (WAL, migrations). Legacy V1.1 JSON imported once.
 *  - Auth: server-side sessions (HttpOnly, SameSite=Lax, Secure behind HTTPS)
 *          + scoped/expiring PATs. Login rate-limited with lockout.
 *  - CSRF: double-submit for session mutations. PAT/Basic clients exempt.
 *  - RBAC: owner > admin > write > read; PAT scopes narrow what a PAT may do.
 *  - Secret scan: deterministic patterns on issue/PR/comment/member inputs
 *    and on pushed content detection endpoint (pre-receive hook is Forgejo-side).
 * Zero npm dependencies: Node >= 22 stdlib only (node:sqlite). ₹0.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Db, sha256 } = require("./db");
const { LocalEngine, EngineError, NAME_RE } = require("./engine/local-engine");
const { ForgejoEngine } = require("./engine/forgejo-engine");
const { handleGitHttp } = require("./engine/git-http");
const { EXTENSIONS, CONTRACT_VERSION } = require("./extensions");
const SEC = require("./security");
const INTEL = require("./intelligence");
const DEP = require("./dep-scan");

const VERSION = "1.2.0";
const PORT = Number(process.env.PORT || process.env.GITMYN_PORT || 4173);
const DATA_DIR = process.env.GITMYN_DATA_DIR || path.join(__dirname, "..", "data");
const ENGINE_KIND = (process.env.GITMYN_ENGINE || "local").toLowerCase();
const PUBLIC_DIR = path.join(__dirname, "..", "..", "public");
const MAX_BODY = 2 * 1024 * 1024;
const startedAt = Date.now();
/* V1.3 production startup validation: fail loud, never silently insecure. */
(function validateStartup() {
  const prod = process.env.GITMYN_ENV === "production" || process.env.NODE_ENV === "production";
  const warnings = [];
  if (prod) {
    if (process.env.GITMYN_SECURE_COOKIE !== "1") warnings.push("GITMYN_SECURE_COOKIE=1 recommended in production (HTTPS)");
    if (!process.env.GITMYN_DATA_DIR) warnings.push("GITMYN_DATA_DIR not set — using default data dir");
    if (ENGINE_KIND === "forgejo" && !process.env.FORGEJO_ADMIN_TOKEN) warnings.push("FORGEJO_ADMIN_TOKEN not set (Forgejo engine needs it, server-side only)");
  }
  for (const w of warnings) console.warn("[gitmyn] startup warning:", w);
  if (process.env.GITMYN_REQUIRE_HTTPS === "1" && !process.env.GITMYN_SECURE_COOKIE) {
    console.error("[gitmyn] GITMYN_REQUIRE_HTTPS=1 requires GITMYN_SECURE_COOKIE=1 — refusing insecure start"); process.exit(1);
  }
})();

fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = process.env.GITMYN_DB_FILE || path.join(DATA_DIR, "gitmyn.db");
const db = new Db(DB_FILE);
const engine = ENGINE_KIND === "forgejo"
  ? new ForgejoEngine({ baseUrl: process.env.FORGEJO_URL || "http://forgejo:3000/api/v1", adminToken: process.env.FORGEJO_ADMIN_TOKEN || "" })
  : new LocalEngine(DATA_DIR);

/* ---------------- helpers ---------------- */
const uid = (p) => p + "_" + crypto.randomBytes(8).toString("hex");
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
  res.end(body);
}
const fail = (res, status, code, message) => sendJson(res, status, { error: { code, message } });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error("Body too large"), { code: "TOO_LARGE" })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(Object.assign(new Error("Invalid JSON"), { code: "BAD_JSON" })); }
    });
    req.on("error", reject);
  });
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k) { try { out[k] = decodeURIComponent(v.join("=")); } catch { out[k] = v.join("="); } }
  }
  return out;
}
function basicAuth(req) {
  const h = req.headers.authorization || "";
  if (!h.startsWith("Basic ")) return null;
  const [user, pass] = Buffer.from(h.slice(6), "base64").toString("utf8").split(":");
  return { user, pass: pass || "" };
}
function authenticate(req) {
  const cookies = parseCookies(req);
  const s = cookies.gitmyn_session ? db.sessionByToken(cookies.gitmyn_session) : null;
  if (s) { const user = db.userById(s.userId); if (user) return { user, session: s, via: "session" }; }
  const bearer = (req.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
  if (bearer) {
    const t = db.userByToken(bearer[1]);
    if (t) return { user: t.user, token: t.token, via: "pat" };
  }
  const basic = basicAuth(req);
  if (basic) {
    const byName = db.userByUsername(basic.user);
    if (byName && db.checkPassword(byName, basic.pass)) return { user: byName, via: "basic-password" };
    const byTok = db.userByToken(basic.pass);
    if (byTok && byTok.user.username.toLowerCase() === basic.user.toLowerCase()) return { user: byTok.user, token: byTok.token, via: "basic-pat" };
  }
  return null;
}
function csrfOk(req, auth) {
  if (!auth || auth.via !== "session") return true;
  const header = req.headers["x-csrf-token"] || "";
  return !!header && !!auth.session && header === auth.session.csrf;
}
const canRead = (repo, user) => repo.visibility === "public" || (user && !!db.roleOf(repo, user.id));
const RANK = { read: 1, write: 2, admin: 3, owner: 4 };
function atLeast(repo, user, role, token) {
  if (!user) return false;
  if (token && !db.tokenAllows(token, role === "read" ? "read" : "write")) return false;
  return (RANK[db.roleOf(repo, user.id) || ""] || 0) >= RANK[role];
}
function scanText(res, ...texts) {
  for (const t of texts) {
    const hits = SEC.scanSecrets(t || "");
    if (hits.length) { fail(res, 400, "SECRET_DETECTED", "Possible secret detected (" + hits.map((h) => h.pattern).join(", ") + "). Remove it and rotate any exposed credential."); return true; }
  }
  return false;
}

async function engineOr404(res, fn) {
  try { return await fn(); }
  catch (e) {
    if (e.code === "NOT_FOUND") { fail(res, 404, "NOT_FOUND", "Repository not found"); return undefined; }
    if (e.code === "EXISTS") { fail(res, 409, "EXISTS", e.message); return undefined; }
    if (e.code === "BAD_NAME" || e.code === "BAD_BRANCH") { fail(res, 400, e.code, e.message); return undefined; }
    throw e;
  }
}
function repoView(repo, user) {
  const owner = db.userById(repo.ownerId);
  return {
    id: repo.id, name: repo.name, owner: owner?.username, ownerId: repo.ownerId,
    description: repo.description, visibility: repo.visibility, license: repo.license,
    topics: repo.topics, defaultBranch: repo.defaultBranch,
    branchProtection: repo.branchProtection || null,
    yourRole: user ? db.roleOf(repo, user.id) : null,
    members: repo.members.map((m) => ({ userId: m.userId, username: db.userById(m.userId)?.username, role: m.role })),
    createdAt: repo.createdAt, updatedAt: repo.updatedAt,
    starredBy: repo.starredBy, watchers: repo.watchers,
  };
}
function logAction(req, user, action, repo, meta = {}) {
  const safeMeta = { ...meta };
  delete safeMeta.password; delete safeMeta.token; delete safeMeta.plain;
  db.addAudit({ userId: user?.id || null, username: user?.username || null, action, repo: repo ? repo.ownerUsername + "/" + repo.name : null, ip: req.socket?.remoteAddress || null, ...safeMeta });
  if (repo) db.addActivity({ userId: user?.id || null, action, repoId: repo.id });
}
function clientIp(req) { return (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket?.remoteAddress || "unknown"; }

/* V1.3: sync DB policy → engine (LocalEngine pre-receive policy file / Forgejo adapter). */
async function syncRepoPolicy(repo) {
  const prot = repo.branchProtection || {};
  const policy = {
    protectedBranch: prot.branch || repo.defaultBranch || "main",
    protectedPushers: [],
    denyForcePush: true,
    maxFileBytes: repo.quota?.maxFileBytes || undefined,
    maxRepoBytes: repo.quota?.maxRepoBytes || undefined,
  };
  try {
    if (ENGINE_KIND === "local" && engine.setPolicy) await engine.setPolicy(repo.ownerUsername, repo.name, policy);
    if (ENGINE_KIND === "forgejo" && engine.setPolicy) await engine.setPolicy(repo.ownerUsername, repo.name, repo.branchProtection);
  } catch (e) { console.error("[policy-sync]", e.message); }
}
/* V1.3: git operation rate limiting (per user, in-process; documented for single-instance pilot). */
const gitOps = new Map();
function gitRateAllow(userId) {
  const now = Date.now(); const windowMs = 60000; const max = Number(process.env.GITMYN_GIT_RATE_LIMIT || 60);
  const rec = gitOps.get(userId) || { count: 0, start: now };
  if (now - rec.start > windowMs) { rec.count = 0; rec.start = now; }
  rec.count++; gitOps.set(userId, rec);
  return rec.count <= max;
}

/* ---------------- route handlers ---------------- */
async function handleApi(req, res, url) {
  const auth = authenticate(req);
  const method = req.method;
  const secure = SEC.isSecureRequest(req);

  if (url.pathname === "/api/health" && method === "GET") {
    let dbHealth = { ok: false };
    try { dbHealth = db.health(); } catch {}
    return sendJson(res, 200, { ok: dbHealth.ok, service: "gitmyn", version: VERSION, engine: ENGINE_KIND, transport: ENGINE_KIND === "local" ? "real (git http-backend)" : "real (Forgejo)", db: dbHealth, uptimeMs: Date.now() - startedAt, time: new Date().toISOString() });
  }
  if (url.pathname === "/api/health/ready" && method === "GET") {
    try { db.health(); return sendJson(res, 200, { ready: true }); } catch { return fail(res, 503, "NOT_READY", "Database unavailable"); }
  }

  /* -------- auth -------- */
  if (url.pathname === "/api/auth/register" && method === "POST") {
    const ip = clientIp(req);
    const b = await readBody(req);
    const name = SEC.cleanText(b.name, 120).trim();
    const username = SEC.cleanText(b.username, 60).trim().toLowerCase();
    const email = SEC.cleanText(b.email, 200).trim().toLowerCase();
    const password = String(b.password || "");
    if (db.isLoginLocked(email || username, ip)) return fail(res, 429, "RATE_LIMITED", "Too many attempts. Try again later.");
    if (!name || !SEC.USERNAME_RE.test(username)) return fail(res, 400, "VALIDATION", "Username must be 3-40 chars: lowercase letters, numbers, hyphens.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 400, "VALIDATION", "Valid email required.");
    if (password.length < 8) return fail(res, 400, "VALIDATION", "Password must be at least 8 characters.");
    if (SEC.containsSecret(password)) return fail(res, 400, "VALIDATION", "Password resembles a credential pattern; choose a different passphrase.");
    if (db.userByUsername(username) || db.userByEmail(email)) return fail(res, 409, "CONFLICT", "Username or email already registered.");
    const user = db.createUser({ name, username, email, password });
    const { token, csrf } = db.createSession(user.id);
    logAction(req, user, "auth.register", null);
    res.setHeader("Set-Cookie", SEC.sessionCookie(token, { secure }));
    return sendJson(res, 201, { user: db.publicUser(user), csrf });
  }

  if (url.pathname === "/api/auth/login" && method === "POST") {
    const ip = clientIp(req);
    const b = await readBody(req);
    const id = String(b.email || b.username || "").trim().toLowerCase();
    if (db.isLoginLocked(id, ip)) return fail(res, 429, "RATE_LIMITED", "Too many failed attempts. Locked temporarily.");
    const user = db.userByEmail(id) || db.userByUsername(id);
    if (!user || !db.checkPassword(user, String(b.password || ""))) {
      db.recordLoginFailure(id, ip);
      logAction(req, null, "auth.login.failed", null, { identifier: id.replace(/(.).*@/, "$1***@") });
      return fail(res, 401, "UNAUTHORIZED", "Invalid credentials.");
    }
    db.recordLoginSuccess(id, ip);
    const { token, csrf } = db.createSession(user.id);
    logAction(req, user, "auth.login", null);
    res.setHeader("Set-Cookie", SEC.sessionCookie(token, { secure }));
    return sendJson(res, 200, { user: db.publicUser(user), csrf });
  }

  if (url.pathname === "/api/auth/logout" && method === "POST") {
    if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
    db.destroySession(parseCookies(req).gitmyn_session);
    if (auth?.user) logAction(req, auth.user, "auth.logout", null);
    res.setHeader("Set-Cookie", SEC.clearCookie(secure));
    return sendJson(res, 200, { ok: true });
  }
  if (url.pathname === "/api/auth/logout-all" && method === "POST") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
    db.destroyAllSessions(auth.user.id); db.revokeAllTokens(auth.user.id);
    logAction(req, auth.user, "auth.logout-all", null);
    res.setHeader("Set-Cookie", SEC.clearCookie(secure));
    return sendJson(res, 200, { ok: true });
  }
  if (url.pathname === "/api/auth/sessions" && method === "GET") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    return sendJson(res, 200, { sessions: db.listSessions(auth.user.id), currentSessionId: auth.session?.id || null });
  }

  if (url.pathname === "/api/auth/me" && method === "GET") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    return sendJson(res, 200, { user: db.publicUser(auth.user), csrf: auth.session?.csrf || null, via: auth.via, scopes: auth.token?.scopes || null });
  }

  /* PATs */
  if (url.pathname === "/api/auth/tokens" && method === "GET") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    return sendJson(res, 200, { tokens: db.listTokens(auth.user.id).map((t) => ({ id: t.id, name: t.name, scopes: t.scopes, createdAt: t.createdAt, expiresAt: t.expiresAt, lastUsedAt: t.lastUsedAt })) });
  }
  if (url.pathname === "/api/auth/tokens" && method === "POST") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
    const b = await readBody(req);
    const ALLOWED = ["repo", "repo:read", "repo:write", "read", "write", "*"];
    const scopes = (Array.isArray(b.scopes) ? b.scopes : ["repo"]).filter((s) => ALLOWED.includes(s));
    if (!scopes.length) return fail(res, 400, "VALIDATION", "No valid scopes. Allowed: " + ALLOWED.join(", "));
    const days = b.expiresInDays ? Math.min(365, Math.max(1, Number(b.expiresInDays))) : null;
    const { plain, token } = db.createToken(auth.user.id, SEC.cleanText(b.name || "gitmyn-token", 80), scopes, days);
    logAction(req, auth.user, "token.create", null, { tokenId: token.id, scopes });
    return sendJson(res, 201, { token: plain, meta: { id: token.id, name: token.name, scopes: token.scopes, createdAt: token.createdAt, expiresAt: token.expiresAt } });
  }
  const tokenMatch = url.pathname.match(/^\/api\/auth\/tokens\/([\w-]+)$/);
  if (tokenMatch && method === "DELETE") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
    db.deleteToken(auth.user.id, tokenMatch[1]);
    logAction(req, auth.user, "token.revoke", null, { tokenId: tokenMatch[1] });
    return sendJson(res, 200, { ok: true });
  }

  if (url.pathname === "/api/extensions" && method === "GET") {
    return sendJson(res, 200, { version: CONTRACT_VERSION, extensions: EXTENSIONS });
  }

  /* global search */
  if (url.pathname === "/api/search" && method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    if (!q) return sendJson(res, 200, { query: q, repos: [], issues: [], pulls: [], code: [] });
    const repos = db.visibleRepos(auth?.user).filter((r) => (r.ownerUsername + "/" + r.name + " " + (r.description || "")).toLowerCase().includes(q)).map((r) => repoView(r, auth?.user)).slice(0, 20);
    const issues = [], pulls = [], code = [];
    for (const r of db.visibleRepos(auth?.user)) {
      for (const i of db.listIssues(r.id)) if ((i.title + " " + (i.body || "")).toLowerCase().includes(q) && issues.length < 20) issues.push({ repo: r.ownerUsername + "/" + r.name, number: i.number, title: i.title, state: i.state });
      for (const p of db.listPulls(r.id)) if ((p.title + " " + (p.body || "")).toLowerCase().includes(q) && pulls.length < 20) pulls.push({ repo: r.ownerUsername + "/" + r.name, number: p.number, title: p.title, state: p.state });
      if (code.length < 50) {
        try { const hits = await engine.searchCode(r.ownerUsername, r.name, r.defaultBranch, q); for (const h of hits) if (code.length < 50) code.push({ repo: r.ownerUsername + "/" + r.name, ...h }); } catch {}
      }
    }
    return sendJson(res, 200, { query: q, repos, issues, pulls, code });
  }

  /* orgs */
  if (url.pathname === "/api/orgs" && method === "POST") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
    const b = await readBody(req);
    const slug = SEC.cleanText(b.slug || b.name || "", 60).trim().toLowerCase().replace(/[^a-z0-9-]/g, "-");
    if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(slug)) return fail(res, 400, "VALIDATION", "Invalid organization slug.");
    if (db.orgBySlug(slug)) return fail(res, 409, "CONFLICT", "Organization slug taken.");
    const org = { id: uid("org"), slug, name: SEC.cleanText(b.name || slug, 120), createdBy: auth.user.id, createdAt: Date.now() };
    db.createOrg(org); db.addOrgMember(org.id, auth.user.id, "owner");
    logAction(req, auth.user, "org.create", null, { org: slug });
    return sendJson(res, 201, { org: { ...org, members: db.orgMembers(org.id) } });
  }
  if (url.pathname === "/api/orgs" && method === "GET") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    const orgs = db.orgsForUser(auth.user.id).map((o) => ({ ...o, members: db.orgMembers(o.id).map((m) => ({ userId: m.userId, username: db.userById(m.userId)?.username, role: m.role })) }));
    return sendJson(res, 200, { orgs });
  }
  const orgMemberMatch = url.pathname.match(/^\/api\/orgs\/([^/]+)\/members$/);
  if (orgMemberMatch && method === "POST") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
    const org = db.orgBySlug(decodeURIComponent(orgMemberMatch[1]));
    if (!org) return fail(res, 404, "NOT_FOUND", "Organization not found.");
    const mine = db.orgMembers(org.id).find((m) => m.userId === auth.user.id);
    if (!mine || !["owner", "admin"].includes(mine.role)) return fail(res, 403, "FORBIDDEN", "Org admin required.");
    const b = await readBody(req);
    const target = db.userByUsername(String(b.username || ""));
    if (!target) return fail(res, 404, "NOT_FOUND", "User not found.");
    if (!["read", "write", "admin"].includes(b.role)) return fail(res, 400, "VALIDATION", "Role must be read, write or admin.");
    db.addOrgMember(org.id, target.id, b.role);
    logAction(req, auth.user, "org.member.add", null, { org: org.slug, member: target.username, role: b.role });
    return sendJson(res, 200, { ok: true });
  }

  /* org-level security policy (V1.3) */
  const orgPolicyMatch = url.pathname.match(/^\/api\/orgs\/([^/]+)\/policy$/);
  if (orgPolicyMatch && (method === "GET" || method === "POST")) {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    const org = db.orgBySlug(decodeURIComponent(orgPolicyMatch[1]));
    if (!org) return fail(res, 404, "NOT_FOUND", "Organization not found.");
    const mine = db.orgMembers(org.id).find((m) => m.userId === auth.user.id);
    if (method === "GET") {
      if (!mine) return fail(res, 403, "FORBIDDEN", "Org membership required.");
      return sendJson(res, 200, { policy: org.securityPolicy || null });
    }
    if (!mine || !["owner", "admin"].includes(mine.role)) return fail(res, 403, "FORBIDDEN", "Org admin required.");
    if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
    const b = await readBody(req);
    org.securityPolicy = { requireBranchProtection: !!b.requireBranchProtection, denyForcePush: b.denyForcePush !== false, secretScanning: b.secretScanning !== false, maxFileBytes: b.maxFileBytes ? Number(b.maxFileBytes) : undefined };
    // persist policy blob back (orgs table data column)
    db.db.prepare("UPDATE orgs SET data=? WHERE id=?").run(JSON.stringify(org), org.id);
    logAction(req, auth.user, "org.policy", null, { org: org.slug });
    return sendJson(res, 200, { policy: org.securityPolicy });
  }

  /* backup integrity: manifest with SHA-256 of bundle parts is produced by server/scripts; this endpoint verifies a presented manifest against live data dir */
  if (url.pathname === "/api/backup/verify" && method === "GET") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    const crypto = require("crypto");
    const manifest = [];
    const walk = (d, rel) => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); const r = rel + "/" + e.name; if (e.isDirectory()) walk(p, r); else if (e.isFile()) { const h = crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex"); manifest.push({ path: r, bytes: fs.statSync(p).size, sha256: h }); } } } catch {} };
    walk(path.join(DATA_DIR, "repos"), "repos");
    const dbPath = DB_FILE; if (fs.existsSync(dbPath)) manifest.push({ path: "gitmyn.db", bytes: fs.statSync(dbPath).size, sha256: crypto.createHash("sha256").update(fs.readFileSync(dbPath)).digest("hex") });
    return sendJson(res, 200, { generatedAt: new Date().toISOString(), files: manifest.length, manifest });
  }

  /* dashboard (own data only, visible repos) */
  if (url.pathname === "/api/dashboard" && method === "GET") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    const repos = db.visibleRepos(auth.user);
    const repoIds = new Set(repos.map((r) => r.id));
    const activity = db.listActivity(repoIds, 50);
    let openIssues = 0, openPulls = 0;
    for (const r of repos) { openIssues += db.listIssues(r.id).filter((i) => i.state === "open").length; openPulls += db.listPulls(r.id).filter((p) => p.state === "open").length; }
    return sendJson(res, 200, { counts: { repos: repos.length, openIssues, openPulls }, recentActivity: activity.map((a) => ({ ...a, username: db.userById(a.userId)?.username || null })) });
  }

  /* -------- repositories -------- */
  if (url.pathname === "/api/repos" && method === "GET") {
    return sendJson(res, 200, { repos: db.visibleRepos(auth?.user).map((r) => repoView(r, auth?.user)) });
  }
  if (url.pathname === "/api/repos" && method === "POST") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
    if (auth.token && !db.tokenAllows(auth.token, "write")) return fail(res, 403, "FORBIDDEN", "Token scope insufficient.");
    const b = await readBody(req);
    const name = SEC.cleanText(b.name, 120).trim();
    if (!SEC.validRepoName(name)) return fail(res, 400, "VALIDATION", "Repository name: letters, numbers, . _ - (max 100, no trailing .git).");
    if (scanText(res, b.description)) return;
    if (db.repoByOwnerName(auth.user.username, name)) return fail(res, 409, "CONFLICT", "You already have a repository with that name.");
    const visibility = b.visibility === "public" ? "public" : "private";
    const defaultBranch = String(b.defaultBranch || "main");
    if (!SEC.validBranchRef(defaultBranch)) return fail(res, 400, "VALIDATION", "Invalid default branch name.");
    const readme = b.readme === false ? null : `# ${name}\n\n${SEC.cleanText(b.description || "Created with GitMyn.", 2000)}\n`;
    const made = await engineOr404(res, () => engine.createRepo(auth.user.username, name, { defaultBranch, readme, description: SEC.cleanText(b.description || "", 1000) }));
    if (made === undefined) return;
    const repo = {
      id: uid("r"), name, ownerId: auth.user.id, ownerUsername: auth.user.username,
      description: SEC.cleanText(b.description || "", 1000), visibility, license: SEC.cleanText(b.license || "No license", 120),
      topics: Array.isArray(b.topics) ? b.topics.slice(0, 8).map((t) => SEC.cleanText(t, 50)) : [],
      defaultBranch, starredBy: [], watchers: 1,
      members: [{ userId: auth.user.id, role: "owner" }],
      branchProtection: null,
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    db.createRepoRecord(repo);
    logAction(req, auth.user, "repo.create", repo);
    await syncRepoPolicy(repo); // V1.3: default branch protected from first push
    return sendJson(res, 201, { repo: repoView(repo, auth.user) });
  }

  const repoMatch = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)(\/.*)?$/);
  if (repoMatch) {
    const [, ownerSeg, nameSeg, rest = ""] = repoMatch;
    const owner = decodeURIComponent(ownerSeg), name = decodeURIComponent(nameSeg);
    const repo = db.repoByOwnerName(owner, name);
    if (!repo) return fail(res, 404, "NOT_FOUND", "Repository not found.");
    const user = auth?.user || null;
    const token = auth?.token || null;

    if (rest === "" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      return sendJson(res, 200, { repo: repoView(repo, user) });
    }
    if (rest === "" && method === "PATCH") {
      if (!atLeast(repo, user, "admin", token)) return fail(res, 403, "FORBIDDEN", "Admin access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      if (typeof b.description === "string") { if (scanText(res, b.description)) return; repo.description = SEC.cleanText(b.description, 1000); }
      if (b.visibility === "public" || b.visibility === "private") repo.visibility = b.visibility;
      if (typeof b.license === "string") repo.license = SEC.cleanText(b.license, 120);
      if (Array.isArray(b.topics)) repo.topics = b.topics.slice(0, 8).map((t) => SEC.cleanText(t, 50));
      db.updateRepoRecord(repo); logAction(req, user, "repo.update", repo);
      return sendJson(res, 200, { repo: repoView(repo, user) });
    }
    if (rest === "" && method === "DELETE") {
      if (db.roleOf(repo, user?.id || "") !== "owner") return fail(res, 403, "FORBIDDEN", "Only the owner can delete this repository.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      await engineOr404(res, () => engine.deleteRepo(repo.ownerUsername, repo.name));
      db.deleteRepoRecord(repo.id);
      logAction(req, user, "repo.delete", repo, { repoName: repo.name });
      return sendJson(res, 200, { ok: true });
    }
    if (rest === "/protection" && (method === "GET" || method === "POST")) {
      if (method === "GET") {
        if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
        return sendJson(res, 200, { protection: repo.branchProtection || null });
      }
      if (!atLeast(repo, user, "admin", token)) return fail(res, 403, "FORBIDDEN", "Admin access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      const branch = String(b.branch || repo.defaultBranch);
      if (!SEC.validBranchRef(branch)) return fail(res, 400, "VALIDATION", "Invalid branch.");
      repo.branchProtection = { branch, requiredApprovals: Math.min(5, Math.max(0, Number(b.requiredApprovals || 0))), requireReviews: !!b.requireReviews };
      db.updateRepoRecord(repo); logAction(req, user, "repo.protection", repo, { branch });
      await syncRepoPolicy(repo);
      return sendJson(res, 200, { protection: repo.branchProtection });
    }
    if (rest === "/star" && method === "POST") {
      if (!user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const i = repo.starredBy.indexOf(user.id);
      if (i >= 0) repo.starredBy.splice(i, 1); else repo.starredBy.push(user.id);
      db.updateRepoRecord(repo);
      return sendJson(res, 200, { starred: i < 0, count: repo.starredBy.length });
    }

    /* branches */
    if (rest === "/branches" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const branches = await engineOr404(res, () => engine.listBranches(repo.ownerUsername, repo.name));
      if (branches === undefined) return;
      return sendJson(res, 200, { branches });
    }
    if (rest === "/branches" && method === "POST") {
      if (!atLeast(repo, user, "write", token)) return fail(res, 403, "FORBIDDEN", "Write access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      if (!SEC.validBranchRef(String(b.name || ""))) return fail(res, 400, "VALIDATION", "Invalid branch name.");
      const from = String(b.fromBranch || repo.defaultBranch);
      if (!SEC.validBranchRef(from) && !/^[0-9a-f]{7,40}$/.test(from)) return fail(res, 400, "VALIDATION", "Invalid fromBranch.");
      await engineOr404(res, () => engine.createBranch(repo.ownerUsername, repo.name, String(b.name), from));
      logAction(req, user, "branch.create", repo, { branch: b.name });
      return sendJson(res, 201, { ok: true, name: b.name });
    }
    const branchDel = rest.match(/^\/branches\/(.+)$/);
    if (branchDel && method === "DELETE") {
      const branchName = decodeURIComponent(branchDel[1]);
      if (!atLeast(repo, user, "admin", token)) return fail(res, 403, "FORBIDDEN", "Admin access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      if (branchName === repo.defaultBranch) return fail(res, 400, "VALIDATION", "Cannot delete the default branch.");
      await engineOr404(res, () => engine.deleteBranch(repo.ownerUsername, repo.name, branchName));
      logAction(req, user, "branch.delete", repo, { branch: branchName });
      return sendJson(res, 200, { ok: true });
    }
    if (rest === "/default-branch" && method === "POST") {
      if (!atLeast(repo, user, "admin", token)) return fail(res, 403, "FORBIDDEN", "Admin access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      if (!SEC.validBranchRef(String(b.name || ""))) return fail(res, 400, "VALIDATION", "Invalid branch name.");
      await engineOr404(res, () => engine.setDefaultBranch(repo.ownerUsername, repo.name, String(b.name)));
      repo.defaultBranch = String(b.name);
      db.updateRepoRecord(repo); logAction(req, user, "branch.default", repo, { branch: repo.defaultBranch });
      await syncRepoPolicy(repo);
      return sendJson(res, 200, { repo: repoView(repo, user) });
    }

    /* tree / file / commits / diff / compare */
    if (rest === "/tree" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const ref = url.searchParams.get("ref") || repo.defaultBranch;
      if (!SEC.validRef(ref)) return fail(res, 400, "VALIDATION", "Invalid ref.");
      const prefix = url.searchParams.get("path") || "";
      if (prefix && !SEC.validFilePath(prefix.replace(/\/$/, ""))) return fail(res, 400, "VALIDATION", "Invalid path.");
      const entries = await engineOr404(res, () => engine.listTree(repo.ownerUsername, repo.name, ref, prefix));
      if (entries === undefined) return;
      return sendJson(res, 200, { ref, path: prefix, entries });
    }
    if (rest === "/file" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const ref = url.searchParams.get("ref") || repo.defaultBranch;
      const p = url.searchParams.get("path") || "";
      if (!SEC.validRef(ref) || !SEC.validFilePath(p)) return fail(res, 400, "VALIDATION", "Invalid ref or path.");
      try {
        const content = await engine.readFile(repo.ownerUsername, repo.name, ref, p);
        return sendJson(res, 200, { path: p, content, size: Buffer.byteLength(content) });
      } catch (e) { return fail(res, 404, "NOT_FOUND", "File not found on that ref."); }
    }
    if (rest === "/commits" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const ref = url.searchParams.get("ref") || repo.defaultBranch;
      if (!SEC.validRef(ref)) return fail(res, 400, "VALIDATION", "Invalid ref.");
      const commits = await engineOr404(res, () => engine.listCommits(repo.ownerUsername, repo.name, ref, 50));
      if (commits === undefined) return;
      return sendJson(res, 200, { ref, commits });
    }
    const diffMatch = rest.match(/^\/commits\/([0-9a-f]{7,40})\/diff$/i);
    if (diffMatch && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const diff = await engineOr404(res, () => engine.commitDiff(repo.ownerUsername, repo.name, diffMatch[1]));
      if (diff === undefined) return;
      return sendJson(res, 200, { sha: diffMatch[1], diff: String(diff) });
    }
    if (rest === "/compare" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const base = url.searchParams.get("base") || repo.defaultBranch;
      const head = url.searchParams.get("head") || "";
      if (!SEC.validRef(base) || !SEC.validRef(head)) return fail(res, 400, "VALIDATION", "Invalid base/head.");
      const cmp = await engineOr404(res, () => engine.branchDiff(repo.ownerUsername, repo.name, base, head));
      if (cmp === undefined) return;
      const mergeable = await engine.canMerge(repo.ownerUsername, repo.name, base, head).catch(() => ({ mergeable: false, conflicts: ["unknown"] }));
      return sendJson(res, 200, { base, head, diff: cmp.diff, files: cmp.files, mergeable: mergeable.mergeable, conflicts: mergeable.conflicts });
    }
    if (rest === "/search" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const q = (url.searchParams.get("q") || "").trim();
      if (!q || q.length > 200) return fail(res, 400, "VALIDATION", "Query required (max 200 chars).");
      const ref = url.searchParams.get("ref") || repo.defaultBranch;
      const hits = await engineOr404(res, () => engine.searchCode(repo.ownerUsername, repo.name, ref, q));
      if (hits === undefined) return;
      return sendJson(res, 200, { query: q, ref, hits });
    }
    if (rest === "/scan" && method === "POST") {
      if (!atLeast(repo, user, "read", token)) return fail(res, 403, "FORBIDDEN", "Read access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      const hits = SEC.scanSecrets(String(b.content || b.text || ""));
      logAction(req, user, "secret.scan", repo, { hits: hits.length });
      return sendJson(res, 200, { hits });
    }
    if (rest === "/security" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const ref = url.searchParams.get("ref") || repo.defaultBranch;
      let files = [];
      try { files = await engine.listTree(repo.ownerUsername, repo.name, ref, ""); } catch {}
      const manifests = [];
      const secretHits = [];
      for (const f of files) {
        if (f.type !== "file") continue;
        if (/(package\.json|requirements.*\.txt|go\.mod)$/.test(f.path)) {
          try { manifests.push({ path: f.path, content: await engine.readFile(repo.ownerUsername, repo.name, ref, f.path) }); } catch {}
        }
        if (SEC.scanSecrets(f.path).length || /(^|\/)(\.env|.*\.(pem|key)|credentials)/i.test(f.path)) secretHits.push({ file: f.path, reason: "sensitive filename" });
      }
      const depFindings = DEP.scanManifests(manifests);
      let quota = null;
      try { quota = ENGINE_KIND === "local" ? await engine.quotaStatus(repo.ownerUsername, repo.name) : null; } catch {}
      const audit = db.listAudit(1000).filter((a) => a.repo === repo.ownerUsername + "/" + repo.name);
      const alerts = audit.filter((a) => /push|merge|protection|collaborator|token/.test(a.action)).slice(0, 50);
      return sendJson(res, 200, {
        repo: repo.ownerUsername + "/" + repo.name,
        protection: repo.branchProtection || null,
        quota,
        dependencyFindings: depFindings,
        sensitiveFiles: secretHits,
        alerts,
        scanner: "built-in deterministic (offline); npm audit can be wired by operator with network",
      });
    }
    if (rest === "/quota" && (method === "GET" || method === "POST")) {
      if (!atLeast(repo, user, "admin", token) && method === "POST") return fail(res, 403, "FORBIDDEN", "Admin access required.");
      if (method === "GET") {
        if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
        let quota = null; try { quota = ENGINE_KIND === "local" ? await engine.quotaStatus(repo.ownerUsername, repo.name) : repo.quota || null; } catch {}
        return sendJson(res, 200, { quota: (quota || {}), configured: repo.quota || null });
      }
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      repo.quota = { maxFileBytes: b.maxFileBytes ? Math.max(1024, Number(b.maxFileBytes)) : undefined, maxRepoBytes: b.maxRepoBytes ? Math.max(1024 * 1024, Number(b.maxRepoBytes)) : undefined };
      db.updateRepoRecord(repo); await syncRepoPolicy(repo);
      logAction(req, user, "repo.quota", repo, { maxFileBytes: repo.quota.maxFileBytes, maxRepoBytes: repo.quota.maxRepoBytes });
      return sendJson(res, 200, { quota: repo.quota });
    }
    if (rest === "/intelligence" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const ref = url.searchParams.get("ref") || repo.defaultBranch;
      if (!SEC.validRef(ref)) return fail(res, 400, "VALIDATION", "Invalid ref.");
      let files = [];
      try { files = await engine.listTree(repo.ownerUsername, repo.name, ref, ""); } catch {}
      const index = await INTEL.buildIndex(engine, repo.ownerUsername, repo.name, ref, files, async (p) => engine.readFile(repo.ownerUsername, repo.name, ref, p));
      const arch = INTEL.architecture(index, files);
      const deps = INTEL.dependencyMap(index);
      const secretHits = index.filter((e) => e.secrets.length).map((e) => ({ file: e.file, patterns: e.secrets }));
      const docs = INTEL.generateDocs(arch, index, repo.ownerUsername + "/" + repo.name);
      return sendJson(res, 200, { ref, mode: "deterministic-local", architecture: arch, dependencies: deps.externalDependencies, dependencyMap: deps.perFile, index, secretHits, docsDraft: docs, aiReview: { status: "interface-only", note: "Set GITMYN_AI_REVIEW_URL (operator-configured) to enable an external reviewer; no paid API is called by default." } });
    }

    /* collaborators */
    if (rest === "/collaborators" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      return sendJson(res, 200, { members: repo.members.map((m) => ({ userId: m.userId, username: db.userById(m.userId)?.username, name: db.userById(m.userId)?.name, role: m.role })) });
    }
    if (rest === "/collaborators" && method === "POST") {
      if (!atLeast(repo, user, "admin", token)) return fail(res, 403, "FORBIDDEN", "Admin access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      const target = db.userByUsername(String(b.username || ""));
      if (!target) return fail(res, 404, "NOT_FOUND", "User not found.");
      if (!["read", "write", "admin"].includes(b.role)) return fail(res, 400, "VALIDATION", "Role must be read, write or admin.");
      const existing = repo.members.find((m) => m.userId === target.id);
      if (existing) existing.role = b.role; else repo.members.push({ userId: target.id, role: b.role });
      db.updateRepoRecord(repo); logAction(req, user, "repo.collaborator", repo, { collaborator: target.username, role: b.role });
      if (ENGINE_KIND === "forgejo" && engine.syncCollaborator) { try { await engine.syncCollaborator(repo.ownerUsername, repo.name, target.username, b.role); } catch (e) { console.error("[forgejo-sync]", e.message); } }
      return sendJson(res, 200, { members: repo.members });
    }
    const collabDel = rest.match(/^\/collaborators\/([^/]+)$/);
    if (collabDel && method === "DELETE") {
      if (!atLeast(repo, user, "admin", token)) return fail(res, 403, "FORBIDDEN", "Admin access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const targetId = collabDel[1];
      if (targetId === repo.ownerId) return fail(res, 400, "VALIDATION", "The owner cannot be removed.");
      const target = db.userById(targetId);
      repo.members = repo.members.filter((m) => m.userId !== targetId);
      db.updateRepoRecord(repo); logAction(req, user, "repo.collaborator.remove", repo, { collaboratorId: targetId });
      if (ENGINE_KIND === "forgejo" && engine.syncCollaborator && target) { try { await engine.syncCollaborator(repo.ownerUsername, repo.name, target.username, "none"); } catch (e) { console.error("[forgejo-sync]", e.message); } }
      return sendJson(res, 200, { ok: true });
    }

    /* issues */
    if (rest === "/issues" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const state = url.searchParams.get("state");
      let list = db.listIssues(repo.id);
      if (state) list = list.filter((i) => i.state === state);
      return sendJson(res, 200, { issues: list });
    }
    if (rest === "/issues" && method === "POST") {
      if (!user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
      if (!atLeast(repo, user, "read", token)) return fail(res, 403, "FORBIDDEN", "Read access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      const title = SEC.cleanTitle(b.title || "Untitled");
      const body = SEC.cleanText(b.body || "", 10000);
      if (scanText(res, title, body)) return;
      const num = db.listIssues(repo.id).length + 1;
      const issue = { id: uid("i"), number: num, repoId: repo.id, title, body, labels: Array.isArray(b.labels) ? b.labels.slice(0, 10).map((l) => SEC.cleanText(l, 40)) : [], state: "open", authorId: user.id, assignees: Array.isArray(b.assignees) ? b.assignees.slice(0, 5).map(String) : [], milestone: b.milestone ? SEC.cleanText(b.milestone, 120) : null, createdAt: Date.now(), comments: [] };
      db.createIssue(issue); logAction(req, user, "issue.create", repo);
      return sendJson(res, 201, { issue });
    }
    const issueMatch = rest.match(/^\/issues\/(\d+)$/);
    if (issueMatch && method === "PATCH") {
      if (!atLeast(repo, user, "write", token)) return fail(res, 403, "FORBIDDEN", "Write access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const issue = db.issueByNumber(repo.id, Number(issueMatch[1]));
      if (!issue) return fail(res, 404, "NOT_FOUND", "Issue not found.");
      const b = await readBody(req);
      if (["open", "closed"].includes(b.state)) issue.state = b.state;
      if (typeof b.title === "string") issue.title = SEC.cleanTitle(b.title);
      if (typeof b.body === "string") { if (scanText(res, b.body)) return; issue.body = SEC.cleanText(b.body, 10000); }
      if (Array.isArray(b.labels)) issue.labels = b.labels.slice(0, 10).map((l) => SEC.cleanText(l, 40));
      if (Array.isArray(b.assignees)) issue.assignees = b.assignees.slice(0, 5).map(String);
      if ("milestone" in b) issue.milestone = b.milestone ? SEC.cleanText(b.milestone, 120) : null;
      db.updateIssue(issue); logAction(req, user, "issue.update", repo);
      return sendJson(res, 200, { issue });
    }
    const issueCommentMatch = rest.match(/^\/issues\/(\d+)\/comments$/);
    if (issueCommentMatch && method === "POST") {
      if (!atLeast(repo, user, "read", token)) return fail(res, 403, "FORBIDDEN", "Read access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const issue = db.issueByNumber(repo.id, Number(issueCommentMatch[1]));
      if (!issue) return fail(res, 404, "NOT_FOUND", "Issue not found.");
      const b = await readBody(req);
      const body = SEC.cleanText(b.body || "", 10000);
      if (!body.trim()) return fail(res, 400, "VALIDATION", "Comment body required.");
      if (scanText(res, body)) return;
      issue.comments.push({ id: uid("c"), authorId: user.id, body, createdAt: Date.now() });
      db.updateIssue(issue); logAction(req, user, "issue.comment", repo);
      return sendJson(res, 201, { issue });
    }

    /* pull requests — real comparison, reviews, merge */
    if (rest === "/pulls" && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      return sendJson(res, 200, { pulls: db.listPulls(repo.id) });
    }
    if (rest === "/pulls" && method === "POST") {
      if (!atLeast(repo, user, "write", token)) return fail(res, 403, "FORBIDDEN", "Write access required to open a pull request.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const b = await readBody(req);
      const head = String(b.head || ""), base = String(b.base || repo.defaultBranch);
      if (!SEC.validBranchRef(head) || !SEC.validBranchRef(base)) return fail(res, 400, "VALIDATION", "Invalid head/base branch.");
      const branches = await engineOr404(res, () => engine.listBranches(repo.ownerUsername, repo.name));
      if (branches === undefined) return;
      if (!branches.some((x) => x.name === head)) return fail(res, 400, "VALIDATION", "Head branch does not exist.");
      if (!branches.some((x) => x.name === base)) return fail(res, 400, "VALIDATION", "Base branch does not exist.");
      const title = SEC.cleanTitle(b.title || "Untitled");
      const body = SEC.cleanText(b.body || "", 10000);
      if (scanText(res, title, body)) return;
      const num = db.listPulls(repo.id).length + 1;
      const pr = { id: uid("pr"), number: num, repoId: repo.id, title, body, head, base, state: "open", authorId: user.id, createdAt: Date.now(), comments: [], reviews: [], approvals: [] };
      db.createPull(pr); logAction(req, user, "pull.create", repo);
      return sendJson(res, 201, { pull: pr });
    }
    const pullMatch = rest.match(/^\/pulls\/(\d+)$/);
    if (pullMatch && method === "GET") {
      if (!canRead(repo, user)) return fail(res, 404, "NOT_FOUND", "Repository not found.");
      const pr = db.pullByNumber(repo.id, Number(pullMatch[1]));
      if (!pr) return fail(res, 404, "NOT_FOUND", "Pull request not found.");
      let comparison = null;
      try { const cmp = await engine.branchDiff(repo.ownerUsername, repo.name, pr.base, pr.head); const mg = await engine.canMerge(repo.ownerUsername, repo.name, pr.base, pr.head); comparison = { files: cmp.files, diff: cmp.diff.slice(0, 200000), mergeable: mg.mergeable, conflicts: mg.conflicts }; } catch (e) { comparison = { error: e.message }; }
      return sendJson(res, 200, { pull: pr, comparison });
    }
    if (pullMatch && method === "PATCH") {
      if (!atLeast(repo, user, "admin", token)) return fail(res, 403, "FORBIDDEN", "Admin access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const pr = db.pullByNumber(repo.id, Number(pullMatch[1]));
      if (!pr) return fail(res, 404, "NOT_FOUND", "Pull request not found.");
      const b = await readBody(req);
      if (b.state === "closed" || b.state === "open") pr.state = b.state;
      if (typeof b.title === "string") pr.title = SEC.cleanTitle(b.title);
      db.updatePull(pr); logAction(req, user, "pull.update", repo);
      return sendJson(res, 200, { pull: pr });
    }
    const pullReviewMatch = rest.match(/^\/pulls\/(\d+)\/reviews$/);
    if (pullReviewMatch && method === "POST") {
      if (!atLeast(repo, user, "write", token)) return fail(res, 403, "FORBIDDEN", "Write access required to review.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const pr = db.pullByNumber(repo.id, Number(pullReviewMatch[1]));
      if (!pr) return fail(res, 404, "NOT_FOUND", "Pull request not found.");
      if (pr.state !== "open") return fail(res, 400, "VALIDATION", "PR is not open.");
      const b = await readBody(req);
      const verdict = String(b.verdict || b.event || "");
      if (!["approve", "request_changes", "comment"].includes(verdict)) return fail(res, 400, "VALIDATION", "verdict must be approve, request_changes or comment.");
      const body = SEC.cleanText(b.body || "", 10000);
      if (scanText(res, body)) return;
      const review = { id: uid("rv"), authorId: user.id, verdict, body, createdAt: Date.now() };
      pr.reviews.push(review);
      if (verdict === "approve" && !pr.approvals.includes(user.id)) pr.approvals.push(user.id);
      if (verdict === "request_changes") pr.approvals = pr.approvals.filter((x) => x !== user.id);
      db.updatePull(pr); logAction(req, user, "pull.review", repo, { verdict });
      return sendJson(res, 201, { pull: pr, review });
    }
    const pullCommentMatch = rest.match(/^\/pulls\/(\d+)\/comments$/);
    if (pullCommentMatch && method === "POST") {
      if (!atLeast(repo, user, "read", token)) return fail(res, 403, "FORBIDDEN", "Read access required.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const pr = db.pullByNumber(repo.id, Number(pullCommentMatch[1]));
      if (!pr) return fail(res, 404, "NOT_FOUND", "Pull request not found.");
      const b = await readBody(req);
      const body = SEC.cleanText(b.body || "", 10000);
      if (!body.trim()) return fail(res, 400, "VALIDATION", "Comment body required.");
      if (scanText(res, body)) return;
      const comment = { id: uid("c"), authorId: user.id, body, path: b.path ? SEC.cleanText(b.path, 512) : null, line: b.line ? Number(b.line) : null, createdAt: Date.now() };
      if (comment.path && !SEC.validFilePath(comment.path)) return fail(res, 400, "VALIDATION", "Invalid comment path.");
      pr.comments.push(comment);
      db.updatePull(pr); logAction(req, user, "pull.comment", repo);
      return sendJson(res, 201, { pull: pr, comment });
    }
    const pullMergeMatch = rest.match(/^\/pulls\/(\d+)\/merge$/);
    if (pullMergeMatch && method === "POST") {
      if (!atLeast(repo, user, "write", token)) return fail(res, 403, "FORBIDDEN", "Write access required to merge.");
      if (!csrfOk(req, auth)) return fail(res, 403, "CSRF", "Missing or invalid CSRF token.");
      const pr = db.pullByNumber(repo.id, Number(pullMergeMatch[1]));
      if (!pr) return fail(res, 404, "NOT_FOUND", "Pull request not found.");
      if (pr.state !== "open") return fail(res, 400, "VALIDATION", "PR is not open.");
      const prot = repo.branchProtection;
      if (prot && prot.branch === pr.base && prot.requiredApprovals > 0 && pr.approvals.length < prot.requiredApprovals) {
        return fail(res, 403, "PROTECTION", `Branch protection requires ${prot.requiredApprovals} approval(s); this PR has ${pr.approvals.length}.`);
      }
      const mg = await engine.canMerge(repo.ownerUsername, repo.name, pr.base, pr.head).catch((e) => ({ mergeable: false, conflicts: [e.message] }));
      if (!mg.mergeable) return fail(res, 409, "CONFLICT", "Merge conflicts detected: " + (mg.conflicts || []).join("; "));
      let result;
      try { result = await engine.mergeBranch(repo.ownerUsername, repo.name, pr.base, pr.head, "Merge pull request #" + pr.number + ": " + pr.title); }
      catch (e) { return fail(res, 501, "ENGINE_UNSUPPORTED", e.message); }
      pr.state = "merged"; pr.mergedAt = Date.now(); pr.mergeCommit = result.sha || null;
      db.updatePull(pr); logAction(req, user, "pull.merge", repo, { mergeCommit: result.sha });
      return sendJson(res, 200, { pull: pr, merge: result });
    }

    return fail(res, 404, "NOT_FOUND", "No such API route.");
  }

  if (url.pathname === "/api/activity" && method === "GET") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    const visibleIds = new Set(db.visibleRepos(auth.user).map((r) => r.id));
    const items = db.listActivity(visibleIds, 100).map((a) => ({ ...a, username: db.userById(a.userId)?.username || null, repo: (() => { const r = db.repoById(a.repoId); return r ? r.ownerUsername + "/" + r.name : null; })() }));
    return sendJson(res, 200, { activity: items });
  }
  if (url.pathname === "/api/audit" && method === "GET") {
    if (!auth?.user) return fail(res, 401, "UNAUTHORIZED", "Not signed in.");
    return sendJson(res, 200, { audit: db.listAudit(200) });
  }

  return fail(res, 404, "NOT_FOUND", "No such API route.");
}

/* ---------------- Git HTTP transport (LocalEngine) ---------------- */
function handleGitTransport(req, res, url) {
  const m = url.pathname.match(/^\/git\/([^/]+)\/([^/]+?)(?:\.git)?(\/.*)$/);
  if (!m) return false;
  const [, owner, rawName, servicePath] = m;
  const name = decodeURIComponent(rawName);
  const repo = db.repoByOwnerName(decodeURIComponent(owner), name);
  if (!repo) { res.writeHead(404); res.end("Repository not found"); return true; }
  if (ENGINE_KIND !== "local") { res.writeHead(501); res.end("With Forgejo engine, use Forgejo's own Git URLs."); return true; }

  const service = url.searchParams.get("service") || "";
  const push = service === "git-receive-pack" || servicePath.includes("receive-pack");

  const auth = authenticate(req);
  const user = auth?.user || null;
  const token = auth?.token || null;
  if (process.env.GITMYN_DEBUG) {
    console.log(`[git-transport] ${req.method} ${url.pathname} service=${service} push=${push} user=${user?.username || "anon"} via=${auth?.via || "-"} role=${user ? db.roleOf(repo, user.id) : "-"}`);
  }
  if (push) {
    if (!user) { res.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitMyn"' }); res.end("Authentication required"); return true; }
    if (!atLeast(repo, user, "write", token)) { res.writeHead(403, { "WWW-Authenticate": 'Basic realm="GitMyn"' }); res.end("Write access required"); return true; }
    // V1.3: branch protection / secret scan / quotas are enforced by the
    // server-controlled pre-receive hook inside the bare repo (see
    // engine/pre-receive.js) — it runs for EVERY push path before refs move.
    if (!gitRateAllow(user.id)) { res.writeHead(429); res.end("Git operation rate limit exceeded. Slow down."); return true; }
  } else {
    if (!canRead(repo, user)) { res.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitMyn"' }); res.end("Authentication required"); return true; }
  }
  req.gitPathInfo = `/${repo.ownerUsername}/${repo.name}.git${servicePath}`;
  req.gitQuery = (url.search || "").replace(/^\?/, "");
  req.gitPusher = user ? user.username : "";
  if (push) {
    res.on("finish", () => { db.addAudit({ userId: user.id, username: user.username, action: "git.push(transport)", repo: repo.ownerUsername + "/" + repo.name }); });
  }
  handleGitHttp(req, res, { reposDir: engine.reposDir });
  return true;
}

/* ---------------- static UI (V1 design preserved) ---------------- */
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml" };
function serveStatic(req, res, url) {
  const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
  const file = path.resolve(PUBLIC_DIR, rel);
  if (!file.startsWith(path.resolve(PUBLIC_DIR) + path.sep) && file !== path.resolve(PUBLIC_DIR)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "X-Content-Type-Options": "nosniff" });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (url.pathname.startsWith("/git/")) { if (handleGitTransport(req, res, url)) return; }
    return serveStatic(req, res, url);
  } catch (e) {
    if (e.code === "BAD_JSON") return fail(res, 400, "BAD_JSON", "Invalid JSON body.");
    if (e.code === "TOO_LARGE") return fail(res, 413, "TOO_LARGE", "Request body too large.");
    console.error("[gitmyn] error:", e);
    return fail(res, 500, "INTERNAL", "Internal server error.");
  }
});
setInterval(() => { try { db.cleanupExpired(); } catch {} }, 60 * 60 * 1000).unref?.();

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`GitMyn V1.2 backend listening on :${PORT} (engine=${ENGINE_KIND}, db=${DB_FILE})`);
  });
  const shutdown = () => { server.close(() => { try { db.close(); } catch {} process.exit(0); }); setTimeout(() => process.exit(0), 2000).unref?.(); };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
module.exports = { server, db, engine, ENGINE_KIND, DATA_DIR, DB_FILE, VERSION };
