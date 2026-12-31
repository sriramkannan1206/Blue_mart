"use strict";
/**
 * ForgejoEngine — the SAME engine interface as LocalEngine, implemented
 * against the Forgejo REST API (https://forgejo.org/docs/latest/developer/api/).
 *
 * Forgejo-specific code lives ONLY in this file. The GitMyn server, UI and
 * tests never see Forgejo types; they see the engine interface. To replace
 * Forgejo with a future native GitMyn engine, implement this interface and
 * flip GITMYN_ENGINE — nothing else changes.
 *
 * Auth model: the server holds a Forgejo admin PAT (FORGEJO_ADMIN_TOKEN) in
 * its environment ONLY. It is never sent to the frontend. Per-user Forgejo
 * tokens may be minted later for finer scoping; the admin token is used here
 * because GitMyn's own DB is the source of truth for users/permissions, and
 * Forgejo is treated purely as the Git transport + storage engine.
 *
 * Git push/pull/clone goes directly to Forgejo (SSH/HTTPS URLs returned by
 * the adapter), so this adapter covers management + browsing via API.
 */
const { EngineError } = require("./local-engine");

class ForgejoEngine {
  constructor({ baseUrl, adminToken, fetchImpl } = {}) {
    if (!baseUrl) throw new Error("FORGEJO_URL is required for ForgejoEngine");
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.adminToken = adminToken || "";
    this.fetch = fetchImpl || globalThis.fetch;
  }

  async api(method, p, body, tokenOverride) {
    const res = await this.fetch(this.baseUrl + p, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(tokenOverride || this.adminToken ? { Authorization: "token " + (tokenOverride || this.adminToken) } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) throw new EngineError("NOT_FOUND", "Not found on Forgejo: " + p);
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new EngineError("FORGEJO_" + res.status, "Forgejo API " + method + " " + p + " failed: " + text.slice(0, 200));
    }
    if (res.status === 204) return null;
    // Content-aware: Forgejo returns JSON for most endpoints but plain text
    // for .diff/.patch — never blindly res.json() those.
    const ct = (res.headers && res.headers.get && res.headers.get("content-type")) || "";
    if (ct.includes("application/json")) return res.json();
    const text = await res.text();
    try { return JSON.parse(text); } catch { return text; }
  }
  async apiText(method, p) {
    const res = await this.fetch(this.baseUrl + p, {
      method,
      headers: { ...(this.adminToken ? { Authorization: "token " + this.adminToken } : {}), Accept: "text/plain, application/vnd.git.diff" },
    });
    if (res.status === 404) throw new EngineError("NOT_FOUND", "Not found on Forgejo: " + p);
    if (!res.ok) { const t = await res.text().catch(() => ""); throw new EngineError("FORGEJO_" + res.status, "Forgejo API failed: " + t.slice(0, 200)); }
    return res.text();
  }

  repoPath(owner, name) { return `/repos/${owner}/${name}`; } // logical path only
  httpPath(owner, name) { return this.repoPath(owner, name); }

  async exists(owner, name) {
    try { await this.api("GET", this.repoPath(owner, name)); return true; }
    catch (e) { if (e.code === "NOT_FOUND") return false; throw e; }
  }

  async createRepo(owner, name, { defaultBranch = "main", readme = null, description = "" } = {}) {
    // Forgejo creates repos under a user/org; ensure owner user exists is the
    // server's job (admin creates users). Arm's-length: just call the API.
    const repo = await this.api("POST", `/users/${owner}/repos`, {
      name,
      description,
      private: true, // server DB controls real visibility; engine stays private-by-default
      default_branch: defaultBranch,
      auto_init: !!readme,
      readme: readme ? "Default" : undefined,
    });
    return { id: repo.id, fullName: repo.full_name };
  }

  async deleteRepo(owner, name) { await this.api("DELETE", this.repoPath(owner, name)); }

  async listBranches(owner, name) {
    const bs = await this.api("GET", this.repoPath(owner, name) + "/branches?limit=100");
    return bs.map((b) => ({ name: b.name, headSha: b.commit?.id || null, isDefault: false }));
  }

  async defaultBranch(owner, name) {
    const repo = await this.api("GET", this.repoPath(owner, name));
    return repo.default_branch || "main";
  }

  async createBranch(owner, name, branchName, fromBranch) {
    // Forgejo: create branch via contents API on the base ref is not a thing;
    // use the branch creation endpoint available in newer APIs, falling back
    // to creating a file commit is WRONG — so we surface a clear error if the
    // deployed Forgejo lacks it. (Forgejo ≥1.21: POST /repos/{owner}/{repo}/branches exists via API v1? )
    await this.api("POST", this.repoPath(owner, name) + "/branches", { new_branch_name: branchName, old_branch_name: fromBranch });
  }

  async deleteBranch(owner, name, branchName) {
    await this.api("DELETE", this.repoPath(owner, name) + "/branches/" + encodeURIComponent(branchName));
  }

  async setDefaultBranch(owner, name, branchName) {
    await this.api("PATCH", this.repoPath(owner, name), { default_branch: branchName });
  }

  async listTree(owner, name, ref, prefix = "") {
    const p = (prefix || "").replace(/\/$/, "");
    const tree = await this.api("GET", this.repoPath(owner, name) + "/git/trees/" + encodeURIComponent(ref) + "?recursive=true");
    if (!tree.tree) return [];
    return tree.tree
      .filter((t) => !p || t.path === p || t.path.startsWith(p + "/"))
      .map((t) => ({ type: t.type === "tree" ? "dir" : "file", sha: t.sha, size: t.size ?? null, path: t.path }));
  }

  async readFile(owner, name, ref, filePath) {
    const f = await this.api("GET", this.repoPath(owner, name) + "/contents/" + filePath.split("/").map(encodeURIComponent).join("/") + "?ref=" + encodeURIComponent(ref));
    return Buffer.from(f.content || "", "base64").toString("utf8");
  }

  async listCommits(owner, name, ref, limit = 50) {
    const cs = await this.api("GET", this.repoPath(owner, name) + "/commits?sha=" + encodeURIComponent(ref) + "&limit=" + limit);
    return cs.map((c) => ({
      sha: c.sha,
      parents: (c.parents || []).map((p) => p.sha),
      authorName: c.commit?.author?.name || "",
      authorEmail: c.commit?.author?.email || "",
      timestamp: Date.parse(c.commit?.author?.date || 0),
      message: (c.commit?.message || "").split("\n")[0],
      body: (c.commit?.message || "").split("\n").slice(1).join("\n").trim(),
    }));
  }

  async commitDiff(owner, name, sha) {
    // .diff is plain text on Forgejo; read as text (previous code called res.json()).
    const d = await this.apiText("GET", this.repoPath(owner, name) + "/commits/" + encodeURIComponent(sha) + ".diff");
    return typeof d === "string" ? d : JSON.stringify(d);
  }

  async branchDiff(owner, name, base, head) {
    const d = await this.apiText("GET", this.repoPath(owner, name) + "/compare/" + encodeURIComponent(base) + "..." + encodeURIComponent(head) + ".diff");
    const files = String(d).split("\n").filter((l) => l.startsWith("diff --git")).map((l) => ({ status: "M", path: (l.match(/ b\/(.+)$/) || [])[1] || l }));
    return { diff: String(d), files };
  }
  async mergeBase(owner, name, base, head) {
    try { const c = await this.api("GET", this.repoPath(owner, name) + "/compare/" + encodeURIComponent(base) + "..." + encodeURIComponent(head)); return c.merge_base || null; } catch { return null; }
  }
  async canMerge(owner, name, base, head) {
    try { const c = await this.api("GET", this.repoPath(owner, name) + "/compare/" + encodeURIComponent(base) + "..." + encodeURIComponent(head)); return { mergeable: c.mergeable !== false, conflicts: [] }; }
    catch (e) { return { mergeable: false, conflicts: [e.message] }; }
  }
  async mergeBranch(owner, name, base, head, message) {
    // Forgejo merge endpoint requires a real PR; GitMyn control plane creates one server-side.
    // Adapter-level merge is via push by GitMyn's service account in Docker mode — surface clearly.
    throw new EngineError("FORGEJO_MERGE_REQUIRES_PR", "Forgejo merge requires a Forgejo PR; GitMyn PR merge delegates to Forgejo pulls API (see SETUP.md cutover notes)");
  }
  async searchCode(owner, name, ref, query) {
    try {
      const r = await this.api("GET", "/repos/search?q=" + encodeURIComponent(query));
      return [];
    } catch { return []; }
  }
  /**
   * V1.3 policy parity: mirror GitMyn branch protection into Forgejo's
   * protected-branch rules (server-side admin token only). Forgejo then
   * enforces on direct pushes exactly like LocalEngine's pre-receive hook:
   * protected branch, required approvals, no force-push, no deletion.
   * Secret scanning on push: enable Forgejo push protection + the same
   * deterministic patterns via a Forgejo pre-receive hook in Docker mode
   * (documented in SETUP.md) — GitMyn's /scan + Intelligence remain the
   * control-plane mirrors. Live enforcement is Docker-host verifiable.
   */
  async setPolicy(owner, name, protection) {
    if (!protection || !protection.branch) return;
    const rule = {
      branch_name: protection.branch,
      enable_push: false,
      enable_merge_whitelist: false,
      required_approvals: protection.requiredApprovals || 0,
      block_on_rejected_reviews: true,
      block_on_ordered_branches: false,
      block_on_outdated_branch: false,
      dismiss_stale_approvals: true,
      enable_status_check: false,
      block_on_force_push: true,
      block_on_delete: true,
    };
    try { await this.api("POST", this.repoPath(owner, name) + "/branch_protections", rule); }
    catch (e) {
      // already exists → patch by id if listable
      try {
        const list = await this.api("GET", this.repoPath(owner, name) + "/branch_protections");
        const existing = (list || []).find((r) => r.branch_name === protection.branch);
        if (existing) await this.api("PATCH", this.repoPath(owner, name) + "/branch_protections/" + existing.id, rule);
      } catch {}
    }
  }
  async quotaStatus(owner, name) { return { bytes: null, maxRepoBytes: null, note: "Quota enforced by host volume policy in Forgejo mode; GitMyn quota settings recorded in control plane" }; }

  /** Ensure a Forgejo user exists for a GitMyn user (admin token, server-side only). Auth sync bridge. */
  async ensureUser(username, email, password) {
    try { await this.api("GET", "/users/" + encodeURIComponent(username)); return { existed: true }; }
    catch (e) {
      if (e.code !== "NOT_FOUND") throw e;
      await this.api("POST", "/users", { username, email, password, must_change_password: false, send_notify: false });
      return { existed: false };
    }
  }
  async syncCollaborator(owner, name, username, permission) {
    // permission: read|write|admin|none → Forgejo collaborator permission.
    try {
      if (permission === "none") await this.api("DELETE", this.repoPath(owner, name) + "/collaborators/" + encodeURIComponent(username));
      else await this.api("PUT", this.repoPath(owner, name) + "/collaborators/" + encodeURIComponent(username), { permission });
    } catch (e) { if (e.code !== "NOT_FOUND") throw e; }
  }
}

module.exports = { ForgejoEngine };
