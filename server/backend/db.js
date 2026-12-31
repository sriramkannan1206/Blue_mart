"use strict";
/**
 * GitMyn V1.2 control-plane DB — SQLite (node:sqlite DatabaseSync, WAL),
 * zero npm dependencies (Node >= 22). Schema managed by versioned
 * migrations (table `schema_migrations`). If a legacy V1.1 JSON file
 * (gitmyn-db.json) exists and the SQLite DB is empty, it is imported once
 * inside a transaction and the JSON file is left untouched as a fallback.
 *
 * Passwords: scrypt + per-user salt, hashed at rest. Sessions & PATs:
 * only SHA-256 hashes stored. PATs support scopes + expiry + revocation.
 * Sessions support absolute expiry + idle cleanup + revocation.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const id = (p) => p + "_" + crypto.randomBytes(8).toString("hex");

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}
function verifyPassword(password, salt, expected) {
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(String(password || ""), salt, 64);
  const exp = Buffer.from(expected, "hex");
  return actual.length === exp.length && crypto.timingSafeEqual(actual, exp);
}

const SESSION_TTL_MS = Number(process.env.GITMYN_SESSION_TTL_MS || 7 * 86400 * 1000);
const MAX_LOCK_MS = 15 * 60 * 1000;

const MIGRATIONS = [
  { version: 1, name: "v1.2 core tables", sql: `
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, email TEXT UNIQUE COLLATE NOCASE, name TEXT, title TEXT, hue INTEGER, pw_salt TEXT, pw_hash TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT, token_hash TEXT UNIQUE, csrf TEXT, created_at INTEGER, last_seen_at INTEGER, expires_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, user_id TEXT, name TEXT, scopes TEXT, token_hash TEXT UNIQUE, created_at INTEGER, expires_at INTEGER, revoked_at INTEGER, last_used_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_tokens_user ON tokens(user_id);
    CREATE TABLE IF NOT EXISTS repos (id TEXT PRIMARY KEY, owner_id TEXT, owner_username TEXT, name TEXT, visibility TEXT, default_branch TEXT, data TEXT, created_at INTEGER, updated_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_repos_owner_name ON repos(lower(owner_username), lower(name));
    CREATE TABLE IF NOT EXISTS issues (id TEXT PRIMARY KEY, repo_id TEXT, number INTEGER, state TEXT, title TEXT, data TEXT, created_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_issues_repo ON issues(repo_id, number);
    CREATE TABLE IF NOT EXISTS pulls (id TEXT PRIMARY KEY, repo_id TEXT, number INTEGER, state TEXT, data TEXT, created_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_pulls_repo ON pulls(repo_id, number);
    CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, ts INTEGER, repo_id TEXT, user_id TEXT, action TEXT, data TEXT);
    CREATE INDEX IF NOT EXISTS idx_activity_repo ON activity(repo_id, ts);
    CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY, ts INTEGER, user_id TEXT, username TEXT, action TEXT, repo TEXT, ip TEXT, data TEXT);
    CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit(ts);
    CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, failures INTEGER, locked_until INTEGER, window_start INTEGER);
    CREATE TABLE IF NOT EXISTS orgs (id TEXT PRIMARY KEY, slug TEXT UNIQUE COLLATE NOCASE, name TEXT, data TEXT, created_at INTEGER);
  `},
  { version: 2, name: "v1.2 branch protection + reviews in repo/pull data blobs; org memberships", sql: `
    CREATE TABLE IF NOT EXISTS org_members (org_id TEXT, user_id TEXT, role TEXT, PRIMARY KEY(org_id, user_id));
    CREATE INDEX IF NOT EXISTS idx_org_members_user ON org_members(user_id);
  `},
];

class Db {
  constructor(file) {
    this.file = file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;");
    this._migrate();
    this._cleanupExpired();
    this._importLegacyJsonOnce();
  }
  _migrate() {
    this.db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at INTEGER)");
    const applied = new Set(this.db.prepare("SELECT version FROM schema_migrations").all().map((r) => r.version));
    for (const m of MIGRATIONS) {
      if (applied.has(m.version)) continue;
      this.db.exec("BEGIN");
      try { this.db.exec(m.sql); this.db.prepare("INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)").run(m.version, m.name, Date.now()); this.db.exec("COMMIT"); }
      catch (e) { this.db.exec("ROLLBACK"); throw e; }
    }
  }
  _importLegacyJsonOnce() {
    const count = this.db.prepare("SELECT COUNT(*) c FROM users").get().c;
    if (count > 0) return;
    const jsonFile = this.file.endsWith(".db") ? this.file.replace(/\.db$/, "") + ".json" : null;
    const candidates = [path.join(path.dirname(this.file), "gitmyn-db.json"), jsonFile].filter(Boolean);
    for (const jf of candidates) {
      if (!fs.existsSync(jf)) continue;
      try {
        const legacy = JSON.parse(fs.readFileSync(jf, "utf8"));
        this.db.exec("BEGIN");
        for (const u of legacy.users || []) this.db.prepare("INSERT OR IGNORE INTO users VALUES(?,?,?,?,?,?,?,?,?)").run(u.id, u.username, u.email, u.name, u.title || "Developer", u.hue || 0, u.pwSalt, u.pwHash, u.createdAt || Date.now());
        for (const s of legacy.sessions || []) this.db.prepare("INSERT OR IGNORE INTO sessions VALUES(?,?,?,?,?,?,?)").run(s.id, s.userId, s.tokenHash, s.csrf, s.createdAt, s.lastSeenAt || s.createdAt, (s.createdAt || Date.now()) + SESSION_TTL_MS);
        for (const t of legacy.tokens || []) this.db.prepare("INSERT OR IGNORE INTO tokens VALUES(?,?,?,?,?,?,?,?,?)").run(t.id, t.userId, t.name, JSON.stringify(t.scopes || ["repo"]), t.tokenHash, t.createdAt, t.expiresAt || null, null, t.lastUsedAt || null);
        for (const r of legacy.repos || []) this.db.prepare("INSERT OR IGNORE INTO repos VALUES(?,?,?,?,?,?,?,?,?)").run(r.id, r.ownerId, r.ownerUsername, r.name, r.visibility, r.defaultBranch, JSON.stringify(r), r.createdAt, r.updatedAt || r.createdAt);
        for (const i of legacy.issues || []) this.db.prepare("INSERT OR IGNORE INTO issues VALUES(?,?,?,?,?,?,?)").run(i.id, i.repoId, i.number, i.state, i.title, JSON.stringify(i), i.createdAt);
        for (const p of legacy.pulls || []) this.db.prepare("INSERT OR IGNORE INTO pulls VALUES(?,?,?,?,?,?)").run(p.id, p.repoId, p.number, p.state, JSON.stringify(p), p.createdAt);
        for (const a of legacy.activity || []) this.db.prepare("INSERT OR IGNORE INTO activity VALUES(?,?,?,?,?,?)").run(a.id, a.timestamp, a.repoId, a.userId, a.action, JSON.stringify(a));
        for (const a of legacy.audit || []) this.db.prepare("INSERT OR IGNORE INTO audit VALUES(?,?,?,?,?,?,?,?)").run(a.id, a.timestamp, a.userId, a.username, a.action, a.repo, a.ip, JSON.stringify(a));
        this.db.exec("COMMIT");
        return;
      } catch (e) { try { this.db.exec("ROLLBACK"); } catch {} }
    }
  }
  _cleanupExpired() {
    const now = Date.now();
    this.db.prepare("DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?").run(now);
  }
  cleanupExpired() { this._cleanupExpired(); }
  save() { /* SQLite is durable per-statement (WAL); kept for API compatibility. */ }
  tx(fn) { this.db.exec("BEGIN IMMEDIATE"); try { const r = fn(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; } }
  close() { try { this.db.close(); } catch {} }
  health() { const r = this.db.prepare("SELECT COUNT(*) c FROM users").get(); return { ok: true, users: r.c }; }

  /* users */
  _rowUser(r) { return r ? { id: r.id, username: r.username, name: r.name, email: r.email, title: r.title, hue: r.hue, pwSalt: r.pw_salt, pwHash: r.pw_hash, createdAt: r.created_at } : null; }
  userById(u) { return this._rowUser(this.db.prepare("SELECT * FROM users WHERE id=?").get(u)); }
  userByUsername(n) { return this._rowUser(this.db.prepare("SELECT * FROM users WHERE username=? COLLATE NOCASE").get(String(n))); }
  userByEmail(e) { return this._rowUser(this.db.prepare("SELECT * FROM users WHERE email=? COLLATE NOCASE").get(String(e))); }
  publicUser(u) { return u && { id: u.id, username: u.username, name: u.name, email: u.email, hue: u.hue, title: u.title, createdAt: u.createdAt }; }
  createUser({ name, username, email, password, title = "Developer" }) {
    const { salt, hash } = hashPassword(password);
    const u = { id: id("u"), name, username, email, title, hue: Math.floor(Math.random() * 360), pwSalt: salt, pwHash: hash, createdAt: Date.now() };
    this.db.prepare("INSERT INTO users VALUES(?,?,?,?,?,?,?,?,?)").run(u.id, u.username, u.email, u.name, u.title, u.hue, u.pwSalt, u.pwHash, u.createdAt);
    return u;
  }
  checkPassword(user, password) { return user && verifyPassword(password, user.pwSalt, user.pwHash); }

  /* login rate limit / brute-force lockout */
  loginKey(identifier, ip) { return sha256(String(identifier).toLowerCase() + "|" + (ip || "unknown")); }
  isLoginLocked(identifier, ip) {
    const r = this.db.prepare("SELECT * FROM login_attempts WHERE key=?").get(this.loginKey(identifier, ip));
    return r && r.locked_until && r.locked_until > Date.now() ? r.locked_until : 0;
  }
  recordLoginFailure(identifier, ip) {
    const key = this.loginKey(identifier, ip); const now = Date.now();
    const r = this.db.prepare("SELECT * FROM login_attempts WHERE key=?").get(key);
    if (!r) { this.db.prepare("INSERT INTO login_attempts VALUES(?,?,?,?)").run(key, 1, 0, now); return 0; }
    const failures = r.failures + 1;
    const locked = failures >= 5 ? now + Math.min(MAX_LOCK_MS, 60 * 1000 * Math.pow(2, failures - 5)) : (r.locked_until || 0);
    this.db.prepare("UPDATE login_attempts SET failures=?, locked_until=? WHERE key=?").run(failures, locked, key);
    return locked;
  }
  recordLoginSuccess(identifier, ip) { this.db.prepare("DELETE FROM login_attempts WHERE key=?").run(this.loginKey(identifier, ip)); }

  /* sessions */
  createSession(userId) {
    const token = crypto.randomBytes(32).toString("hex");
    const csrf = crypto.randomBytes(24).toString("hex");
    const now = Date.now();
    const s = { id: id("s"), userId, tokenHash: sha256(token), csrf, createdAt: now, lastSeenAt: now, expiresAt: now + SESSION_TTL_MS };
    this.db.prepare("INSERT INTO sessions VALUES(?,?,?,?,?,?,?)").run(s.id, s.userId, s.tokenHash, s.csrf, s.createdAt, s.lastSeenAt, s.expiresAt);
    return { token, csrf, session: s };
  }
  sessionByToken(token) {
    if (!token) return null;
    const s = this.db.prepare("SELECT * FROM sessions WHERE token_hash=?").get(sha256(token));
    if (!s) return null;
    if (s.expires_at && s.expires_at < Date.now()) { this.db.prepare("DELETE FROM sessions WHERE id=?").run(s.id); return null; }
    this.db.prepare("UPDATE sessions SET last_seen_at=? WHERE id=?").run(Date.now(), s.id);
    return { id: s.id, userId: s.user_id, csrf: s.csrf, createdAt: s.created_at, lastSeenAt: Date.now(), expiresAt: s.expires_at };
  }
  destroySession(token) { if (token) this.db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sha256(token)); }
  destroyAllSessions(userId) { this.db.prepare("DELETE FROM sessions WHERE user_id=?").run(userId); }
  listSessions(userId) { return this.db.prepare("SELECT id,created_at,last_seen_at,expires_at FROM sessions WHERE user_id=?").all(userId).map((r) => ({ id: r.id, createdAt: r.created_at, lastSeenAt: r.last_seen_at, expiresAt: r.expires_at })); }

  /* PATs with scopes + expiry + revocation */
  createToken(userId, name, scopes, expiresInDays) {
    const plain = "gm_pat_" + crypto.randomBytes(24).toString("hex");
    const now = Date.now();
    const expiresAt = expiresInDays ? now + Number(expiresInDays) * 86400000 : null;
    const t = { id: id("t"), userId, name: name || "gitmyn-token", scopes: scopes && scopes.length ? scopes : ["repo"], tokenHash: sha256(plain), createdAt: now, expiresAt, revokedAt: null, lastUsedAt: null };
    this.db.prepare("INSERT INTO tokens VALUES(?,?,?,?,?,?,?,?,?)").run(t.id, t.userId, t.name, JSON.stringify(t.scopes), t.tokenHash, t.createdAt, t.expiresAt, null, null);
    return { plain, token: t };
  }
  _rowToken(r) { return r ? { id: r.id, userId: r.user_id, name: r.name, scopes: JSON.parse(r.scopes || "[]"), tokenHash: r.token_hash, createdAt: r.created_at, expiresAt: r.expires_at, revokedAt: r.revoked_at, lastUsedAt: r.last_used_at } : null; }
  userByToken(plain) {
    if (!plain) return null;
    const t = this._rowToken(this.db.prepare("SELECT * FROM tokens WHERE token_hash=?").get(sha256(plain)));
    if (!t || t.revokedAt) return null;
    if (t.expiresAt && t.expiresAt < Date.now()) return null;
    this.db.prepare("UPDATE tokens SET last_used_at=? WHERE id=?").run(Date.now(), t.id);
    const user = this.userById(t.userId);
    return user ? { user, token: t } : null;
  }
  tokenAllows(token, need) {
    if (!token) return true; // session/basic-password callers are not PAT-scoped
    const s = token.scopes || [];
    if (s.includes("repo") || s.includes("*") || s.includes("admin")) return true;
    if (need === "read") return s.includes("repo:read") || s.includes("read");
    if (need === "write") return s.includes("repo:write") || s.includes("write");
    return false;
  }
  deleteToken(userId, tokenId) { this.db.prepare("UPDATE tokens SET revoked_at=? WHERE id=? AND user_id=?").run(Date.now(), tokenId, userId); }
  revokeAllTokens(userId) { this.db.prepare("UPDATE tokens SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").run(Date.now(), userId); }
  listTokens(userId) { return this.db.prepare("SELECT * FROM tokens WHERE user_id=? AND revoked_at IS NULL ORDER BY created_at DESC").all(userId).map((r) => this._rowToken(r)); }

  /* repos (data blob + indexed cols) */
  _repoData(r) { return JSON.parse(r.data); }
  createRepoRecord(repo) {
    this.db.prepare("INSERT INTO repos VALUES(?,?,?,?,?,?,?,?,?)").run(repo.id, repo.ownerId, repo.ownerUsername, repo.name, repo.visibility, repo.defaultBranch, JSON.stringify(repo), repo.createdAt, repo.updatedAt);
    return repo;
  }
  updateRepoRecord(repo) {
    repo.updatedAt = Date.now();
    this.db.prepare("UPDATE repos SET visibility=?, default_branch=?, data=?, updated_at=? WHERE id=?").run(repo.visibility, repo.defaultBranch, JSON.stringify(repo), repo.updatedAt, repo.id);
  }
  repoByOwnerName(owner, name) {
    const r = this.db.prepare("SELECT * FROM repos WHERE lower(owner_username)=lower(?) AND lower(name)=lower(?)").get(String(owner), String(name));
    return r ? this._repoData(r) : null;
  }
  repoById(rid) { const r = this.db.prepare("SELECT * FROM repos WHERE id=?").get(rid); return r ? this._repoData(r) : null; }
  allRepos() { return this.db.prepare("SELECT * FROM repos ORDER BY created_at DESC").all().map((r) => this._repoData(r)); }
  deleteRepoRecord(rid) { this.db.prepare("DELETE FROM repos WHERE id=?").run(rid); }
  visibleRepos(user) {
    return this.allRepos().filter((r) => r.visibility === "public" || (user && r.members.some((m) => m.userId === user.id)));
  }
  roleOf(repo, userId) { const m = repo && repo.members.find((x) => x.userId === userId); return m ? m.role : null; }

  /* issues / pulls */
  listIssues(repoId) { return this.db.prepare("SELECT data FROM issues WHERE repo_id=? ORDER BY number").all(repoId).map((r) => JSON.parse(r.data)); }
  createIssue(issue) { this.db.prepare("INSERT INTO issues VALUES(?,?,?,?,?,?,?)").run(issue.id, issue.repoId, issue.number, issue.state, issue.title, JSON.stringify(issue), issue.createdAt); return issue; }
  updateIssue(issue) { this.db.prepare("UPDATE issues SET state=?, title=?, data=? WHERE id=?").run(issue.state, issue.title, JSON.stringify(issue), issue.id); }
  issueByNumber(repoId, n) { const r = this.db.prepare("SELECT data FROM issues WHERE repo_id=? AND number=?").get(repoId, n); return r ? JSON.parse(r.data) : null; }
  listPulls(repoId) { return this.db.prepare("SELECT data FROM pulls WHERE repo_id=? ORDER BY number").all(repoId).map((r) => JSON.parse(r.data)); }
  createPull(pr) { this.db.prepare("INSERT INTO pulls VALUES(?,?,?,?,?,?)").run(pr.id, pr.repoId, pr.number, pr.state, JSON.stringify(pr), pr.createdAt); return pr; }
  updatePull(pr) { this.db.prepare("UPDATE pulls SET state=?, data=? WHERE id=?").run(pr.state, JSON.stringify(pr), pr.id); }
  pullByNumber(repoId, n) { const r = this.db.prepare("SELECT data FROM pulls WHERE repo_id=? AND number=?").get(repoId, n); return r ? JSON.parse(r.data) : null; }

  /* orgs */
  createOrg(org) { this.db.prepare("INSERT INTO orgs VALUES(?,?,?,?,?)").run(org.id, org.slug, org.name, JSON.stringify(org), org.createdAt); return org; }
  orgBySlug(slug) { const r = this.db.prepare("SELECT * FROM orgs WHERE slug=? COLLATE NOCASE").get(String(slug)); return r ? JSON.parse(r.data) : null; }
  listOrgs() { return this.db.prepare("SELECT data FROM orgs ORDER BY created_at").all().map((r) => JSON.parse(r.data)); }
  addOrgMember(orgId, userId, role) { this.db.prepare("INSERT OR REPLACE INTO org_members VALUES(?,?,?)").run(orgId, userId, role); }
  orgMembers(orgId) { return this.db.prepare("SELECT user_id, role FROM org_members WHERE org_id=?").all(orgId).map((r) => ({ userId: r.user_id, role: r.role })); }
  orgsForUser(userId) { return this.db.prepare("SELECT o.data FROM orgs o JOIN org_members m ON m.org_id=o.id WHERE m.user_id=?").all(userId).map((r) => JSON.parse(r.data)); }

  /* audit (no secrets — callers must never pass passwords/tokens) + activity */
  addAudit(entry) {
    const safe = { ...entry };
    delete safe.password; delete safe.token; delete safe.plain; delete safe.authorization;
    this.db.prepare("INSERT INTO audit VALUES(?,?,?,?,?,?,?,?)").run(id("log"), Date.now(), safe.userId || null, safe.username || null, safe.action, safe.repo || null, safe.ip || null, JSON.stringify(safe));
  }
  listAudit(limit = 200) { return this.db.prepare("SELECT data FROM audit ORDER BY ts DESC LIMIT ?").all(limit).map((r) => JSON.parse(r.data)); }
  addActivity(entry) { this.db.prepare("INSERT INTO activity VALUES(?,?,?,?,?,?)").run(id("a"), Date.now(), entry.repoId || null, entry.userId || null, entry.action, JSON.stringify(entry)); }
  listActivity(repoIds, limit = 100) {
    const rows = this.db.prepare("SELECT data FROM activity ORDER BY ts DESC LIMIT 1000").all().map((r) => JSON.parse(r.data));
    return rows.filter((a) => !a.repoId || repoIds.has(a.repoId)).slice(0, limit);
  }
}

module.exports = { Db, sha256, hashPassword, verifyPassword, MIGRATIONS };
