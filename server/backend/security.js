"use strict";
/**
 * GitMyn V1.2 security helpers: input validation, secret scanning,
 * cookie construction. Pure functions — unit-testable, no I/O.
 */
const BRANCH_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,199}$/;
const REPO_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const USERNAME_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;

function validBranchRef(name) {
  if (!name || typeof name !== "string") return false;
  if (!BRANCH_RE.test(name)) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{") || name.endsWith("/") || name.endsWith(".lock")) return false;
  if (name.startsWith("-") || name.includes("~") || name.includes("^") || name.includes(":") || name.includes(":") || /[\x00-\x1f\x7f]/.test(name)) return false;
  for (const seg of name.split("/")) { if (!seg || seg.startsWith(".") || seg.endsWith(".lock")) return false; }
  return true;
}
function validRepoName(name) {
  if (!REPO_NAME_RE.test(name || "")) return false;
  if (name === "." || name === ".." || name.endsWith(".git")) return false;
  if (name.includes("..")) return false;
  return true;
}
function validFilePath(p) {
  if (typeof p !== "string" || !p || p.length > 512) return false;
  if (p.startsWith("/") || p.includes("\\") || p.includes("\0")) return false;
  const segs = p.split("/");
  if (segs.some((s) => s === "" || s === "." || s === "..")) return false;
  return true;
}
function validRef(ref) {
  // SHA (7-40 hex) or branch-like ref that passes git check-ref-format rules enforced above (slashes allowed).
  if (/^[0-9a-f]{7,40}$/i.test(ref || "")) return true;
  return validBranchRef(ref);
}
function cleanText(v, max = 5000) { return String(v == null ? "" : v).slice(0, max); }
function cleanTitle(v) { return cleanText(v, 300).replace(/[\x00-\x1f\x7f]/g, " ").trim(); }

/* Secret patterns (deterministic, documented false-positive tradeoff). */
const SECRET_PATTERNS = [
  { id: "private-key", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { id: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: "github-token", re: /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { id: "gitmyn-pat", re: /\bgm_pat_[0-9a-f]{32,}\b/ },
  { id: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { id: "generic-secret-assignment", re: /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i },
  { id: "bearer-token", re: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/ },
];
function scanSecrets(text) {
  const hits = [];
  if (!text) return hits;
  for (const { id, re } of SECRET_PATTERNS) {
    const m = String(text).match(re);
    if (m) hits.push({ pattern: id, redacted: m[0].slice(0, 6) + "…" + m[0].length + "chars" });
  }
  return hits;
}
function containsSecret(text) { return scanSecrets(text).length > 0; }

/* Cookie: Secure only behind HTTPS (GITMYN_SECURE_COOKIE=1 or x-forwarded-proto=https); explicit dev escape hatch. */
function sessionCookie(token, { maxAgeSec = 604800, secure } = {}) {
  const parts = [`gitmyn_session=${token}`, "HttpOnly", "Path=/", "SameSite=Lax", `Max-Age=${maxAgeSec}`];
  const useSecure = secure === true || (process.env.GITMYN_SECURE_COOKIE === "1");
  if (useSecure) parts.push("Secure");
  return parts.join("; ");
}
function clearCookie(secure) {
  const parts = ["gitmyn_session=", "HttpOnly", "Path=/", "SameSite=Lax", "Max-Age=0"];
  if (secure === true || process.env.GITMYN_SECURE_COOKIE === "1") parts.push("Secure");
  return parts.join("; ");
}
function isSecureRequest(req) {
  return req.socket && req.socket.encrypted || (req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
}

module.exports = { BRANCH_RE, REPO_NAME_RE, USERNAME_RE, validBranchRef, validRepoName, validFilePath, validRef, cleanText, cleanTitle, SECRET_PATTERNS, scanSecrets, containsSecret, sessionCookie, clearCookie, isSecureRequest };
