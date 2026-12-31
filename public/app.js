/* GitMyn V1 foundation app.
   Control-plane logic is REAL (auth sessions, repo CRUD, permissions, branch
   and commit views) over a local store. Git transport (push/pull/clone) is
   SIMULATED in this phase — see docs/V1-ARCHITECTURE.md §2/§5. */
(function () {
  "use strict";
  const KEY = "gitmyn.v3.store";
  const root = document.getElementById("app");

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = (p) => p + "_" + Math.random().toString(36).slice(2, 9);
  const newSha = () => Array.from({ length: 40 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
  const fmtBytes = (b) => (b < 1024 ? b + " B" : (b / 1024).toFixed(1) + " KB");
  const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const rel = (t) => {
    const s = Math.max(0, (Date.now() - t) / 1000);
    if (s < 3600) return Math.max(1, Math.floor(s / 60)) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    if (s < 86400 * 30) return Math.floor(s / 86400) + "d ago";
    return fmtDate(t);
  };
  const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const avatarColor = (u) => `background:hsl(${u.hue} 55% 72%);color:hsl(${u.hue} 45% 18%)`;

  /* ---------- store ---------- */
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) { const d = JSON.parse(raw); if (d && d.schema === 1) return d; }
    } catch (e) { /* fall through to seed */ }
    const seed = JSON.parse(JSON.stringify(window.GITMYN_SEED));
    save(seed);
    return seed;
  }
  function save(db) { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} }
  let db = load();

  const me = () => db.users.find((u) => u.id === db.session?.userId) || null;
  const getUser = (id) => db.users.find((u) => u.id === id);
  const getRepo = (id) => db.repos.find((r) => r.id === id);
  const myRole = (repo) => repo.members.find((m) => m.userId === me()?.id)?.role || null;
  const canWrite = (repo) => ["owner", "admin", "write"].includes(myRole(repo) || "");
  const canAdmin = (repo) => ["owner", "admin"].includes(myRole(repo) || "");
  const visibleRepos = () => db.repos.filter((r) => r.visibility === "public" || myRole(r));

  /* ---------- router state ---------- */
  const state = {
    page: "overview", // overview | repos | explore | activity
    repoId: null, repoTab: "code", branch: null, path: "", file: null, commit: null, simLog: [],
    repoFilter: "all", repoQuery: "", sort: "recent",
  };

  /* ---------- tiny markdown (headings, bold, code, lists, tables, links) ---------- */
  function inlineMd(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  }
  function renderMd(src) {
    const out = []; let inList = false, inCode = false, codeBuf = [], inTable = false, tableRows = [];
    const flushList = () => { if (inList) { out.push("</ul>"); inList = false; } };
    const flushTable = () => {
      if (!inTable) return;
      const rows = tableRows.map((r, i) => {
        const cells = r.split("|").slice(1, -1).map((c) => c.trim());
        if (i === 1 && cells.every((c) => /^:?-+:?$/.test(c))) return null;
        const tag = i === 0 ? "th" : "td";
        return "<tr>" + cells.map((c) => `<${tag}>${inlineMd(c)}</${tag}>`).join("") + "</tr>";
      }).filter(Boolean);
      out.push("<table>" + rows.join("") + "</table>");
      inTable = false; tableRows = [];
    };
    for (const line of src.split("\n")) {
      if (line.startsWith("```")) {
        if (inCode) { out.push("<pre><code>" + esc(codeBuf.join("\n")) + "</code></pre>"); codeBuf = []; inCode = false; }
        else { flushList(); flushTable(); inCode = true; }
        continue;
      }
      if (inCode) { codeBuf.push(line); continue; }
      if (/^\s*\|.*\|\s*$/.test(line)) { flushList(); inTable = true; tableRows.push(line); continue; }
      flushTable();
      const h = line.match(/^(#{1,3})\s+(.*)$/);
      if (h) { flushList(); out.push(`<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`); continue; }
      if (/^\s*-\s+/.test(line)) { if (!inList) { out.push("<ul>"); inList = true; } out.push("<li>" + inlineMd(line.replace(/^\s*-\s+/, "")) + "</li>"); continue; }
      flushList();
      if (line.trim()) out.push("<p>" + inlineMd(line) + "</p>");
    }
    flushList(); flushTable();
    if (inCode) out.push("<pre><code>" + esc(codeBuf.join("\n")) + "</code></pre>");
    return out.join("\n");
  }

  /* ---------- icons ---------- */
  const I = {
    grid: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    repo: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/></svg>',
    compass: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>',
    pulse: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>',
    search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    star: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
    branch: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>',
    commit: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><line x1="1.05" y1="12" x2="7" y2="12"/><line x1="17.01" y1="12" x2="22.96" y2="12"/></svg>',
    folder: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
    file: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
    lock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
    globe: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>',
    shield: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    plus: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    eye: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
    logout: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
  };

  const avatar = (u, sm) => u ? `<span class="avatar${sm ? " avatar-sm" : ""}" style="${avatarColor(u)}" title="${esc(u.name)}">${initials(u.name)}</span>` : "";
  const visChip = (r) => r.visibility === "public"
    ? `<span class="chip chip-public">${I.globe} Public</span>`
    : `<span class="chip chip-private">${I.lock} Private</span>`;
  const roleChip = (role) => `<span class="chip chip-role-${role}">${role}</span>`;

  /* ---------- toast & modal ---------- */
  function toast(msg, err) {
    const wrap = $("#toasts");
    const el = document.createElement("div");
    el.className = "toast" + (err ? " err" : "");
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }
  function openModal(title, bodyHtml, footHtml) {
    closeModal();
    const back = document.createElement("div");
    back.className = "modal-back"; back.id = "modal-back";
    back.innerHTML = `<div class="modal" role="dialog" aria-label="${esc(title)}">
      <div class="modal-head"><h2>${esc(title)}</h2><button class="x-btn" data-close aria-label="Close">✕</button></div>
      <div class="modal-body">${bodyHtml}</div>
      ${footHtml ? `<div class="modal-foot">${footHtml}</div>` : ""}
    </div>`;
    document.body.appendChild(back);
    back.addEventListener("click", (e) => { if (e.target === back) closeModal(); });
    $("[data-close]", back).addEventListener("click", closeModal);
    const first = $("input, select, textarea", back); if (first) first.focus();
    return back;
  }
  function closeModal() { $("#modal-back")?.remove(); }

  /* ---------- auth screens ---------- */
  function renderAuth(mode, error) {
    const u = me();
    if (u) { renderShell(); return; }
    const isSignin = mode !== "signup";
    root.innerHTML = `
    <div class="auth-wrap">
      <aside class="auth-side">
        <div class="brand"><span class="brand-mark">G</span><span class="brand-name">Git<span>Myn</span></span></div>
        <div class="auth-hero">
          <h2>Our code, forged at home.</h2>
          <p>GitMyn is the Myn ecosystem's own source hosting platform — standard Git protocol, zero extra spend, no dependency on outside forges for our future.</p>
          <ul class="auth-points">
            <li><span class="dot">1</span><span><b>Standard Git first.</b> Push, pull and clone over the real protocol — never a reimplementation of Git internals.</span></li>
            <li><span class="dot">2</span><span><b>Private by default.</b> Per-repository roles for owners, admins, writers and readers.</span></li>
            <li><span class="dot">3</span><span><b>Built on Myn Central governance.</b> Isolated branches, CEO-gated merges, encrypted backups.</span></li>
          </ul>
        </div>
        <div class="auth-foot">GitMyn V1 foundation · Myn ecosystem · ₹0 additional spend<br/>Prototype build — transport is simulated until the self-hosted server phase.</div>
      </aside>
      <main class="auth-main">
        <div class="auth-card">
          <h1>${isSignin ? "Welcome back" : "Create your account"}</h1>
          <p class="sub">${isSignin ? "Sign in to your Myn workspace." : "Join the Myn workspace. Accounts here are local to this V1 prototype."}</p>
          ${error ? `<div class="form-error" role="alert">${esc(error)}</div>` : ""}
          <form id="auth-form" novalidate>
            ${isSignin ? "" : `
            <div class="field"><label for="f-name">Full name</label><input id="f-name" type="text" autocomplete="name" placeholder="Sriram K K" required /></div>
            <div class="field"><label for="f-username">Username</label><input id="f-username" type="text" autocomplete="username" placeholder="sriramkannan" required /><div class="hint">Lowercase letters, numbers and hyphens. Used in clone URLs.</div></div>`}
            <div class="field"><label for="f-email">Email</label><input id="f-email" type="email" autocomplete="email" placeholder="you@myn.local" required /></div>
            <div class="field"><label for="f-pass">Password</label><input id="f-pass" type="password" autocomplete="${isSignin ? "current-password" : "new-password"}" placeholder="••••••••" required /></div>
            <button class="btn btn-primary btn-block" type="submit">${isSignin ? "Sign in" : "Create account"}</button>
          </form>
          <div class="switch-line">
            <span>${isSignin ? "New to GitMyn?" : "Already have an account?"}</span>
            <button class="btn btn-ghost btn-sm" id="auth-switch" type="button">${isSignin ? "Create account" : "Sign in"}</button>
          </div>
          <p class="form-note">Demo workspace — use any email and a password of 4+ characters,<br/>or pick a seeded user below after creating an account. Seeded users:<br/><span class="mono">sriram@myn.local · claude@myn.local · captain@myn.local</span></p>
          <div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
            ${db.users.slice(0, 3).map((x) => `<button class="btn btn-sm" data-quick="${x.id}" type="button">Continue as ${esc(x.username)}</button>`).join("")}
          </div>
        </div>
      </main>
    </div>`;
    $("#auth-switch").addEventListener("click", () => renderAuth(isSignin ? "signup" : "signin"));
    $$("[data-quick]").forEach((b) => b.addEventListener("click", () => {
      db.session = { userId: b.dataset.quick, signedInAt: Date.now() }; save(db);
      state.page = "overview"; renderShell(); toast("Signed in to the demo workspace (SIMULATED auth).");
    }));
    $("#auth-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const email = $("#f-email").value.trim().toLowerCase();
      const pass = $("#f-pass").value;
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return renderAuth(mode, "Enter a valid email address.");
      if (pass.length < 4) return renderAuth(mode, "Password must be at least 4 characters in this prototype.");
      let user = db.users.find((x) => x.email.toLowerCase() === email);
      if (isSignin) {
        if (!user) return renderAuth(mode, "No account with that email yet — create one, or use a seeded user below.");
      } else {
        const name = $("#f-name").value.trim();
        const username = $("#f-username").value.trim().toLowerCase();
        if (!name) return renderAuth(mode, "Please enter your full name.");
        if (!/^[a-z0-9][a-z0-9-]*$/.test(username)) return renderAuth(mode, "Username may contain lowercase letters, numbers and hyphens only.");
        if (db.users.some((x) => x.username === username)) return renderAuth(mode, "That username is taken — pick another.");
        if (user) return renderAuth(mode, "An account with that email already exists. Sign in instead.");
        user = { id: uid("u"), username, name, email, hue: Math.floor(Math.random() * 360), title: "Developer" };
        db.users.push(user);
      }
      db.session = { userId: user.id, signedInAt: Date.now() };
      save(db);
      state.page = "overview"; state.repoId = null;
      renderShell();
      toast(isSignin ? `Welcome back, ${user.name}.` : `Account created — welcome, ${user.name}.`);
    });
  }

  /* ---------- shell ---------- */
  function renderShell() {
    const u = me();
    if (!u) { renderAuth("signin"); return; }
    const nav = (page, icon, label) => `<button class="nav-item${state.page === page && !state.repoId ? " active" : ""}" data-nav="${page}">${icon}${label}</button>`;
    root.innerHTML = `
    <div class="shell">
      <aside class="rail">
        <div class="brand"><span class="brand-mark">G</span><span class="brand-name">Git<span>Myn</span></span></div>
        ${nav("overview", I.grid, "Overview")}
        ${nav("repos", I.repo, "Repositories")}
        ${nav("explore", I.compass, "Explore")}
        ${nav("activity", I.pulse, "Activity")}
        <div class="nav-section">YOUR REPOSITORIES</div>
        ${visibleRepos().slice(0, 5).map((r) => `<button class="nav-item" data-open-repo="${r.id}">${I.repo}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(getUser(r.ownerId)?.username || "myn")}/${esc(r.name)}</span></button>`).join("")}
        <div class="rail-sp"></div>
        <div class="rail-user">
          ${avatar(u)}
          <div style="min-width:0;flex:1">
            <div style="font-weight:650;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(u.name)}</div>
            <div class="faint small">@${esc(u.username)} · ${esc(u.title || "Developer")}</div>
          </div>
          <button class="icon-btn" id="signout" title="Sign out" aria-label="Sign out">${I.logout}</button>
        </div>
      </aside>
      <div class="maincol">
        <header class="topbar">
          <div class="search">${I.search}<input id="global-search" type="text" placeholder="Search repositories, files, people…" aria-label="Search" value="${esc(state.repoQuery)}" /></div>
          <span class="chip chip-sim" title="Git transport is simulated in V1">V1 · SIMULATED TRANSPORT</span>
          <button class="btn btn-primary btn-sm" id="new-repo-top">${I.plus} New repository</button>
        </header>
        <main class="content" id="content"></main>
      </div>
    </div>
    <div class="toast-wrap" id="toasts"></div>`;
    $("#signout").addEventListener("click", () => {
      db.session = null; save(db); state.repoId = null; renderAuth("signin"); toast("Signed out.");
    });
    $("#new-repo-top").addEventListener("click", openNewRepoModal);
    $$("[data-nav]").forEach((b) => b.addEventListener("click", () => { state.page = b.dataset.nav; state.repoId = null; state.commit = null; renderShell(); }));
    $$("[data-open-repo]").forEach((b) => b.addEventListener("click", () => openRepo(b.dataset.openRepo)));
    $("#global-search").addEventListener("input", (e) => {
      state.repoQuery = e.target.value;
      if (state.repoId) { state.page = "repos"; state.repoId = null; }
      const c = $("#content"); if (c) renderPage();
    });
    renderPage();
  }

  function renderPage() {
    const c = $("#content"); if (!c) return;
    if (state.repoId) return renderRepo(c);
    if (state.page === "repos") return renderRepos(c);
    if (state.page === "explore") return renderExplore(c);
    if (state.page === "activity") return renderActivity(c);
    return renderOverview(c);
  }

  /* ---------- overview ---------- */
  function renderOverview(c) {
    const u = me();
    const mine = visibleRepos();
    const starred = mine.filter((r) => r.starredBy.includes(u.id));
    const commits = mine.reduce((a, r) => a + r.commits.length, 0);
    const branches = mine.reduce((a, r) => a + r.branches.length, 0);
    c.innerHTML = `
      <div class="page-head">
        <div><h1>Good to see you, ${esc(u.name.split(" ")[0])}</h1>
        <p>Your Myn workspace at a glance. GitMyn is in V1 foundation: the control plane is real, Git transport is simulated until the self-hosted server phase.</p></div>
        <button class="btn btn-primary" id="ov-new">${I.plus} New repository</button>
      </div>
      <div class="stat-row">
        <div class="stat"><div class="n">${mine.length}</div><div class="l">REPOSITORIES VISIBLE</div></div>
        <div class="stat"><div class="n">${commits}</div><div class="l">COMMITS (DEMO)</div></div>
        <div class="stat"><div class="n">${branches}</div><div class="l">BRANCHES</div></div>
        <div class="stat"><div class="n">${starred.length}</div><div class="l">STARRED BY YOU</div></div>
      </div>
      <div class="about-grid">
        <section class="panel"><div class="panel-head"><h2>Recent repositories</h2><span class="faint small" style="margin-left:auto">updated ${mine[0] ? rel(mine[0].updatedAt) : "—"}</span></div>
          <div class="panel-body" style="padding:6px 18px">${repoListHtml(mine.slice(0, 3))}</div></section>
        <section class="panel"><div class="panel-head"><h2>V1 foundation status</h2></div>
          <div class="panel-body">
            <div class="kv">
              <div class="row"><span class="k">Authentication</span><span class="v">Local prototype accounts</span></div>
              <div class="row"><span class="k">Repositories & permissions</span><span class="v">Working (demo store)</span></div>
              <div class="row"><span class="k">Code browser · commits · branches</span><span class="v">Working (seeded history)</span></div>
              <div class="row"><span class="k">Git push / pull / clone</span><span class="v">Simulated — server phase next</span></div>
              <div class="row"><span class="k">Spend</span><span class="v">₹0</span></div>
            </div>
            <p class="small muted" style="margin:14px 0 0">Next milestone: self-hosted Forgejo/Gitea engine behind this same interface, with SSH keys, scoped PATs and encrypted Drive backups. No cutover from GitHub without CEO approval.</p>
          </div></section>
      </div>
      <section class="panel" style="margin-top:16px"><div class="panel-head"><h2>Latest activity</h2></div>
        <div class="panel-body" style="padding:6px 18px">${activityHtml(db.activity.slice(0, 4))}</div></section>`;
    $("#ov-new").addEventListener("click", openNewRepoModal);
    bindRepoCards(c);
  }

  function repoListHtml(repos) {
    if (!repos.length) return `<div class="empty" style="margin:10px 0"><h3>No repositories yet</h3><p>Create your first repository to get started.</p></div>`;
    return repos.map((r) => {
      const owner = getUser(r.ownerId);
      const def = r.branches.find((b) => b.name === r.defaultBranch);
      const head = r.commits.find((x) => x.id === def?.headCommitId) || r.commits[0];
      return `<article class="repo-card" style="margin:10px 0">
        <span class="avatar" style="${owner ? avatarColor(owner) : ""}">${owner ? initials(owner.name) : "?"}</span>
        <div class="grow">
          <div style="display:flex;gap:9px;align-items:center;flex-wrap:wrap">
            <button class="repo-name" data-open-repo="${r.id}" style="background:none;border:0;color:var(--bone);padding:0;cursor:pointer">${esc(owner?.username || "myn")}<span class="faint"> / </span><span style="color:var(--copper-bright)">${esc(r.name)}</span></button>
            ${visChip(r)}
          </div>
          <p class="repo-desc">${esc(r.description || "No description yet.")}</p>
          <div class="repo-meta">
            <span>${I.branch} ${esc(r.defaultBranch)}</span>
            <span>${I.commit} ${r.commits.length} commits</span>
            <span>Updated ${rel(r.updatedAt)}</span>
            ${head ? `<span class="mono" title="${esc(head.message)}">${esc(head.sha.slice(0, 7))}</span>` : ""}
            ${(r.topics || []).map((t) => `<span class="topic">${esc(t)}</span>`).join("")}
          </div>
        </div>
        <button class="icon-btn${r.starredBy.includes(me().id) ? " on" : ""}" data-star="${r.id}" aria-label="Star repository">${I.star} ${r.starredBy.length}</button>
      </article>`;
    }).join("");
  }
  function bindRepoCards(scope) {
    $$("[data-open-repo]", scope).forEach((b) => b.addEventListener("click", () => openRepo(b.dataset.openRepo)));
    $$("[data-star]", scope).forEach((b) => b.addEventListener("click", () => {
      const r = getRepo(b.dataset.star); if (!r) return;
      const i = r.starredBy.indexOf(me().id);
      if (i >= 0) r.starredBy.splice(i, 1); else r.starredBy.push(me().id);
      save(db); renderPage();
    }));
  }

  /* ---------- repositories page ---------- */
  function filteredRepos(list) {
    let out = [...list];
    const q = state.repoQuery.trim().toLowerCase();
    if (q) out = out.filter((r) => (r.name + " " + (r.description || "") + " " + (getUser(r.ownerId)?.username || "")).toLowerCase().includes(q));
    if (state.repoFilter === "mine") out = out.filter((r) => r.ownerId === me().id);
    if (state.repoFilter === "starred") out = out.filter((r) => r.starredBy.includes(me().id));
    if (state.repoFilter === "public") out = out.filter((r) => r.visibility === "public");
    if (state.sort === "name") out.sort((a, b) => a.name.localeCompare(b.name));
    else if (state.sort === "oldest") out.sort((a, b) => a.createdAt - b.createdAt);
    else out.sort((a, b) => b.updatedAt - a.updatedAt);
    return out;
  }
  function renderRepos(c) {
    const list = filteredRepos(visibleRepos());
    c.innerHTML = `
      <div class="page-head"><div><h1>Repositories</h1><p>Every repository you can access in this workspace. Private repositories only appear for their members.</p></div>
      <button class="btn btn-primary" id="rp-new">${I.plus} New repository</button></div>
      <div class="toolbar">
        <div class="seg" role="tablist" aria-label="Filter repositories">
          ${[["all", "All"], ["mine", "Owned by me"], ["starred", "Starred"], ["public", "Public"]].map(([v, l]) =>
            `<button data-filter="${v}" class="${state.repoFilter === v ? "active" : ""}" role="tab">${l}</button>`).join("")}
        </div>
        <select id="rp-sort" aria-label="Sort repositories" style="width:auto">
          <option value="recent" ${state.sort === "recent" ? "selected" : ""}>Recently updated</option>
          <option value="name" ${state.sort === "name" ? "selected" : ""}>Name</option>
          <option value="oldest" ${state.sort === "oldest" ? "selected" : ""}>Oldest created</option>
        </select>
        <span class="faint small" style="margin-left:auto">${list.length} shown</span>
      </div>
      <div class="repo-list">${repoListHtml(list)}</div>`;
    $("#rp-new").addEventListener("click", openNewRepoModal);
    $$("[data-filter]", c).forEach((b) => b.addEventListener("click", () => { state.repoFilter = b.dataset.filter; renderPage(); }));
    $("#rp-sort").addEventListener("change", (e) => { state.sort = e.target.value; renderPage(); });
    bindRepoCards(c);
  }

  function renderExplore(c) {
    const pub = filteredRepos(db.repos.filter((r) => r.visibility === "public"));
    const rest = filteredRepos(visibleRepos().filter((r) => r.visibility !== "public"));
    c.innerHTML = `
      <div class="page-head"><div><h1>Explore</h1><p>Public Myn repositories anyone signed in can browse, plus your private work below.</p></div></div>
      <section class="panel" style="margin-bottom:16px"><div class="panel-head"><h2>Public repositories</h2><span class="chip chip-public" style="margin-left:auto">${I.globe} Open</span></div>
        <div class="panel-body" style="padding:6px 18px">${repoListHtml(pub)}</div></section>
      <section class="panel"><div class="panel-head"><h2>Your private repositories</h2><span class="chip chip-private" style="margin-left:auto">${I.lock} Members only</span></div>
        <div class="panel-body" style="padding:6px 18px">${repoListHtml(rest)}</div></section>`;
    bindRepoCards(c);
  }

  function activityHtml(items) {
    if (!items.length) return `<p class="muted" style="padding:12px 0">No activity yet.</p>`;
    return items.map((a) => {
      const u = getUser(a.userId); const r = getRepo(a.repoId);
      return `<div class="activity-item">${avatar(u, true)}
        <div><strong>${esc(u?.name || "Someone")}</strong> <span class="muted">${esc(a.text)}</span>
        ${r ? `<button class="commit-msg" data-open-repo="${r.id}" style="font-size:14px">${esc(r.name)}</button>` : ""}
        <span class="muted">· ${esc(a.target || "")}</span>
        <div class="faint small">${rel(a.timestamp)}</div></div></div>`;
    }).join("");
  }
  function renderActivity(c) {
    c.innerHTML = `<div class="page-head"><div><h1>Activity</h1><p>Recent events across repositories you can access.</p></div></div>
      <section class="panel"><div class="panel-head"><h2>Workspace activity</h2></div>
      <div class="panel-body" style="padding:6px 18px">${activityHtml(db.activity)}</div></section>`;
    bindRepoCards(c);
  }

  /* ---------- repo workspace ---------- */
  function openRepo(id) {
    const r = getRepo(id); if (!r) return;
    state.repoId = id; state.page = "repos"; state.repoTab = "code";
    state.branch = r.defaultBranch; state.path = ""; state.file = null; state.commit = null; state.simLog = [];
    renderShell();
  }
  function curRepo() { return getRepo(state.repoId); }
  function curBranch() { const r = curRepo(); return r.branches.find((b) => b.name === state.branch) || r.branches.find((b) => b.name === r.defaultBranch) || r.branches[0]; }
  function branchCommits(r, b) {
    if (!b) return [];
    const byId = new Map(r.commits.map((x) => [x.id, x]));
    const seen = new Set(); const out = []; let cur = byId.get(b.headCommitId);
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); out.push(cur); cur = (cur.parents || []).map((p) => byId.get(p)).find(Boolean); }
    return out;
  }
  function treeFor(r, b) {
    const t = (b.headCommitId && r.trees?.[b.headCommitId]) || r.trees?.[b.id];
    if (t) return t;
    const head = r.commits.find((x) => x.id === b.headCommitId);
    return [];
  }
  function dirEntries(r, b, prefix) {
    const files = treeFor(r, b).filter((f) => f.path.startsWith(prefix));
    const dirs = new Map(); const direct = [];
    for (const f of files) {
      const rest = f.path.slice(prefix.length);
      const seg = rest.split("/")[0];
      if (rest.includes("/")) { if (!dirs.has(seg)) dirs.set(seg, f); }
      else direct.push(f);
    }
    const entries = [...dirs.entries()].map(([name, f]) => ({ type: "dir", name, path: prefix + name + "/", lastCommitId: f.lastCommitId }));
    for (const f of direct) entries.push({ type: "file", name: f.path.slice(prefix.length), path: f.path, size: f.size, lastCommitId: f.lastCommitId, content: f.content });
    entries.sort((a, b2) => (a.type === b2.type ? a.name.localeCompare(b2.name) : a.type === "dir" ? -1 : 1));
    return entries;
  }

  function renderRepo(c) {
    const r = curRepo();
    if (!r || !myRole(r) && r.visibility !== "public") {
      c.innerHTML = `<div class="empty"><h3>Repository not available</h3><p>This private repository is not shared with you.</p><button class="btn" id="back-repos" style="margin-top:12px">Back to repositories</button></div>`;
      $("#back-repos").addEventListener("click", () => { state.repoId = null; renderShell(); });
      return;
    }
    const owner = getUser(r.ownerId);
    const role = myRole(r);
    const tabs = [["code", "Code"], ["commits", "Commits"], ["branches", "Branches"], ["clone", "Clone · Push · Pull"], ["settings", "Settings & access"]];
    let body = "";
    if (state.commit) body = commitDetailHtml(r, state.commit);
    else if (state.repoTab === "code") body = state.file ? fileViewHtml(r) : codeTabHtml(r);
    else if (state.repoTab === "commits") body = commitsTabHtml(r);
    else if (state.repoTab === "branches") body = branchesTabHtml(r);
    else if (state.repoTab === "clone") body = cloneTabHtml(r);
    else body = settingsTabHtml(r);

    c.innerHTML = `
      <div class="repo-crumb">
        ${avatar(owner, true)}
        <button class="owner" data-crumb-owner style="background:none;border:0;color:var(--bone-dim);padding:0">${esc(owner?.username || "myn")}</button>
        <span class="slash">/</span><span class="rname">${esc(r.name)}</span>
        ${visChip(r)}
        ${role ? roleChip(role) : `<span class="chip">read-only</span>`}
        <span style="margin-left:auto;display:flex;gap:8px">
          <button class="icon-btn${r.starredBy.includes(me().id) ? " on" : ""}" data-star="${r.id}">${I.star} ${r.starredBy.length}</button>
        </span>
      </div>
      <p class="muted" style="margin:0 0 16px;max-width:72ch">${esc(r.description || "")}</p>
      <nav class="tabs" aria-label="Repository sections">
        ${tabs.map(([id, label]) => `<button class="tab${!state.commit && state.repoTab === id ? " active" : ""}" data-tab="${id}">${label}</button>`).join("")}
      </nav>
      ${body}`;
    $$("[data-tab]", c).forEach((b) => b.addEventListener("click", () => { state.repoTab = b.dataset.tab; state.commit = null; state.file = null; renderPage(); }));
    $("[data-crumb-owner]")?.addEventListener("click", () => { state.repoQuery = owner?.username || ""; state.repoId = null; state.page = "repos"; renderShell(); });
    bindRepoCards(c);
    bindRepoBody(c, r);
  }

  function branchPickerHtml(r) {
    return `<label class="visually-hidden" for="branch-pick" style="position:absolute;left:-9999px">Switch branch</label>
    <select id="branch-pick" style="width:auto" aria-label="Switch branch">
      ${r.branches.map((b) => `<option value="${esc(b.name)}" ${b.name === state.branch ? "selected" : ""}>${esc(b.name)}${b.name === r.defaultBranch ? " (default)" : ""}</option>`).join("")}
    </select>`;
  }

  function codeTabHtml(r) {
    const b = curBranch();
    const commits = branchCommits(r, b);
    const latest = commits[0];
    const entries = dirEntries(r, b, state.path);
    const pathParts = state.path.split("/").filter(Boolean);
    const crumbs = [`<button data-crumb="">${esc(r.name)}</button>`]
      .concat(pathParts.map((p, i) => `<button data-crumb="${pathParts.slice(0, i + 1).join("/")}/">${esc(p)}</button>`)).join('<span class="faint">/</span>');
    const readmeFile = entries.find((e) => e.type === "file" && /^readme\.md$/i.test(e.name));
    const la = latest ? getUser(latest.authorId) : null;
    return `
    ${!canWrite(r) ? `<div class="readonly-note">${I.lock}<span>You have <strong>${esc(myRole(r) || "read-only")}</strong> access via ${r.visibility === "public" ? "public visibility" : "membership"}. Push and branch creation need write access or above.</span></div>` : ""}
    <div class="toolbar">
      ${branchPickerHtml(r)}
      <span class="chip">${I.branch} ${r.branches.length} branch${r.branches.length === 1 ? "" : "es"}</span>
      <span class="chip">${I.commit} ${commits.length} commits on this branch</span>
      <span style="margin-left:auto;display:flex;gap:8px">
        <button class="btn btn-sm" id="goto-clone">Clone</button>
        ${canWrite(r) ? `<button class="btn btn-sm" id="new-branch-from-code">${I.plus} New branch</button>` : ""}
      </span>
    </div>
    <section class="panel" style="margin-bottom:16px">
      ${latest ? `<div class="latest-commit">${avatar(la, true)}
        <span><span class="msg">${esc(latest.message)}</span> <span class="faint small">by ${esc(la?.name || "")} · ${rel(latest.timestamp)}</span></span>
        <button class="sha" data-open-commit="${latest.id}" title="View commit">${latest.sha.slice(0, 7)}</button>
        <span class="faint small" style="margin-left:auto">${I.commit} ${commits.length}</span></div>` : ""}
      <div class="panel-head" style="border-bottom:1px solid var(--line-soft)">
        <div class="crumbs">${crumbs}</div>
        <span class="faint small" style="margin-left:auto">${entries.length} items</span>
      </div>
      ${entries.length ? `<table class="tree-table"><thead><tr><th style="width:38%">Name</th><th>Latest commit</th><th style="text-align:right">Size</th></tr></thead><tbody>
        ${state.path ? `<tr><td><button class="tree-name" data-dir="${pathParts.slice(0, -1).join("/") ? pathParts.slice(0, -1).join("/") + "/" : ""}">${I.folder} ..</button></td><td class="faint">—</td><td></td></tr>` : ""}
        ${entries.map((e) => {
          const lc = r.commits.find((x) => x.id === e.lastCommitId);
          return `<tr><td><button class="tree-name" ${e.type === "dir" ? `data-dir="${esc(e.path)}"` : `data-file="${esc(e.path)}"`}>${e.type === "dir" ? I.folder : I.file} ${esc(e.name)}</button></td>
          <td class="muted" style="max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${lc ? esc(lc.message) : "—"} <span class="faint">${lc ? rel(lc.timestamp) : ""}</span></td>
          <td style="text-align:right" class="muted">${e.type === "file" ? fmtBytes(e.size || 0) : "—"}</td></tr>`;
        }).join("")}
      </tbody></table>` : `<div class="empty" style="border:0"><h3>Empty branch</h3><p>This branch has no files yet. Push code to get started.</p></div>`}
    </section>
    ${readmeFile ? `<section class="panel"><div class="panel-head"><h2>${esc(readmeFile.name)}</h2></div><div class="readme">${renderMd(readmeFile.content || "")}</div></section>` : ""}`;
  }

  function fileViewHtml(r) {
    const b = curBranch();
    const f = treeFor(r, b).find((x) => x.path === state.file);
    if (!f) { state.file = null; return codeTabHtml(r); }
    const lines = (f.content || "").split("\n");
    const isText = /\.(md|txt|js|ts|css|html|json|yml|yaml|toml|sh)$/i.test(f.path) || f.path === "Dockerfile";
    const parent = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/") + 1) : "";
    return `
    <div class="crumbs" style="margin-bottom:14px"><button data-crumb="${esc(parent)}">← back to ${esc(parent ? parent : r.name)}</button></div>
    <section class="panel">
      <div class="panel-head"><span class="mono" style="font-size:13.5px">${esc(f.path)}</span>
        <span class="faint small">${lines.length} lines · ${fmtBytes(f.size || 0)}</span>
        <span style="margin-left:auto;display:flex;gap:8px">
          <button class="icon-btn" id="copy-file">${I.copy} Copy raw</button>
          <button class="icon-btn" id="download-file">Download</button>
        </span></div>
      ${isText ? `<div class="code-view"><table><tbody>${lines.map((l, i) => `<tr><td class="ln">${i + 1}</td><td class="src">${esc(l) || " "}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="panel-body"><p class="muted">Binary or unsupported preview. Use Download to save the file locally.</p></div>`}
    </section>
    ${/readme\.md$/i.test(f.path) ? `<section class="panel" style="margin-top:16px"><div class="panel-head"><h2>Rendered README</h2></div><div class="readme">${renderMd(f.content || "")}</div></section>` : ""}`;
  }

  function commitsTabHtml(r) {
    const b = curBranch();
    const commits = branchCommits(r, b);
    return `
    <div class="toolbar">${branchPickerHtml(r)}<span class="chip">${I.commit} ${commits.length} commits</span></div>
    <section class="panel"><div class="commit-list">
      ${commits.length ? commits.map((cm) => {
        const a = getUser(cm.authorId);
        return `<div class="commit-row"><span class="timeline-dot"></span>${avatar(a, true)}
          <div style="flex:1;min-width:0">
            <button class="commit-msg" data-open-commit="${cm.id}">${esc(cm.message)}</button>
            <div class="faint small">${esc(a?.name || "")} committed ${rel(cm.timestamp)} · ${cm.changes.reduce((s, ch) => s + ch.additions, 0)} additions · ${cm.changes.reduce((s, ch) => s + ch.deletions, 0)} deletions</div>
          </div>
          <button class="sha" data-open-commit="${cm.id}">${cm.sha.slice(0, 7)}</button>
          <button class="icon-btn" data-copy-sha="${cm.sha}" title="Copy full SHA" aria-label="Copy full SHA">${I.copy}</button>
        </div>`;
      }).join("") : `<div class="empty" style="border:0"><h3>No commits yet</h3><p>Push your first commit to start history.</p></div>`}
    </div></section>`;
  }

  function commitDetailHtml(r, commitId) {
    const cm = r.commits.find((x) => x.id === commitId);
    if (!cm) { state.commit = null; return codeTabHtml(r); }
    const a = getUser(cm.authorId);
    return `
    <button class="btn btn-ghost btn-sm" id="back-commits" style="margin-bottom:12px;padding-left:0">← Back to commits</button>
    <section class="panel" style="margin-bottom:16px"><div class="panel-body">
      <h2 style="font-family:var(--font-display);margin:0 0 8px;font-size:20px">${esc(cm.message)}</h2>
      ${cm.body ? `<p class="muted" style="white-space:pre-wrap;margin:0 0 12px">${esc(cm.body)}</p>` : ""}
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        ${avatar(a, true)}<span>${esc(a?.name || "")} <span class="faint">committed ${rel(cm.timestamp)} (${fmtDate(cm.timestamp)})</span></span>
        <span class="sha">${cm.sha}</span>
        <button class="icon-btn" data-copy-sha="${cm.sha}">${I.copy} Copy SHA</button>
        <span class="chip">${cm.changes.length} file${cm.changes.length === 1 ? "" : "s"} changed</span>
      </div>
    </div></section>
    ${cm.changes.map((ch) => `
    <section class="panel" style="margin-bottom:14px">
      <div class="panel-head"><span class="mono" style="font-size:13px">${esc(ch.path)}</span>
        <span class="chip ${ch.status === "added" ? "chip-public" : ch.status === "deleted" ? "chip-private" : ""}">${esc(ch.status)}</span>
        <span class="small" style="margin-left:auto"><span style="color:var(--ok)">+${ch.additions}</span> <span style="color:var(--danger)">−${ch.deletions}</span></span></div>
      <div class="diff-view" style="padding:10px 0">${ch.diff.map(([kind, text]) => {
        const cls = kind === "add" ? "diff-add" : kind === "del" ? "diff-del" : "diff-ctx";
        const sign = kind === "add" ? "+" : kind === "del" ? "−" : " ";
        return `<div class="diff-line ${cls}"><span class="no">${sign}</span><span>${esc(text.replace(/^ /, ""))}</span></div>`;
      }).join("")}</div>
    </section>`).join("")}`;
  }

  function branchesTabHtml(r) {
    const b = curBranch();
    return `
    <div class="toolbar">
      <span class="muted">${r.branches.length} branches · ${esc(r.defaultBranch)} is the default. Protected branches cannot be deleted.</span>
      ${canWrite(r) ? `<button class="btn btn-primary btn-sm" id="new-branch" style="margin-left:auto">${I.plus} New branch</button>` : `<span class="chip" style="margin-left:auto">${I.lock} Write access required</span>`}
    </div>
    <section class="panel">
      ${r.branches.map((br) => {
        const head = r.commits.find((x) => x.id === br.headCommitId);
        const isCur = br.name === state.branch;
        const isDef = br.name === r.defaultBranch;
        return `<div class="branch-row">
          ${I.branch}
          <span class="branch-name">${esc(br.name)}</span>
          ${isDef ? `<span class="chip chip-role-admin">default</span>` : ""}
          ${br.protected ? `<span class="chip chip-private">${I.lock} protected</span>` : ""}
          ${isCur ? `<span class="chip chip-public">current</span>` : ""}
          <span class="muted small" style="flex:1;min-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${head ? esc(head.message) : ""} <span class="faint">· ${head ? rel(head.timestamp) : ""}</span></span>
          <span class="faint small">↑${br.ahead || 0} ↓${br.behind || 0}</span>
          ${!isCur ? `<button class="btn btn-sm" data-switch-branch="${esc(br.name)}">Switch</button>` : ""}
          ${canAdmin(r) && !isDef && !br.protected ? `<button class="btn btn-danger btn-sm" data-del-branch="${br.id}">Delete</button>` : ""}
        </div>`;
      }).join("")}
    </section>
    <p class="faint small" style="margin-top:12px">Current branch shown in the code browser: <span class="mono">${esc(state.branch)}</span></p>`;
  }

  function cloneTabHtml(r) {
    const owner = getUser(r.ownerId);
    const host = "git.myn.local";
    const httpsUrl = `https://${host}/${owner?.username || "myn"}/${r.name}.git`;
    const sshUrl = `git@${host}:${owner?.username || "myn"}/${r.name}.git`;
    return `
    <div class="readonly-note" style="border-color:rgba(216,178,92,0.35)">${I.shield}<span><strong>SIMULATED in V1.</strong> Commands below show the real shapes GitMyn will serve. The push/pull buttons rehearse the workflow against the demo store — no network traffic. Real transport arrives with the self-hosted server phase.</span></div>
    <section class="panel" style="margin-bottom:16px"><div class="panel-head"><h2>Clone this repository</h2></div><div class="panel-body">
      <div class="field"><label>HTTPS</label><div class="clone-box"><code>${esc(httpsUrl)}</code><button class="btn btn-sm" data-copy-text="${esc("git clone " + httpsUrl)}">${I.copy} Copy</button></div></div>
      <div class="field"><label>SSH</label><div class="clone-box"><code>${esc(sshUrl)}</code><button class="btn btn-sm" data-copy-text="${esc("git clone " + sshUrl)}">${I.copy} Copy</button></div></div>
      <p class="muted small" style="margin:0">Clone with a branch: <span class="mono">git clone -b ${esc(state.branch)} ${esc(httpsUrl)}</span></p>
    </div></section>
    <section class="panel"><div class="panel-head"><h2>Rehearse push & pull <span class="chip chip-sim">SIMULATED</span></h2></div><div class="panel-body">
      ${canWrite(r) ? `<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
        <button class="btn btn-primary" id="sim-push">Simulate push to ${esc(state.branch)}</button>
        <button class="btn" id="sim-pull">Simulate pull</button>
        <button class="btn btn-ghost" id="sim-clear">Clear log</button>
      </div>` : `<p class="muted">Your role (${esc(myRole(r) || "reader")}) cannot push to this repository.</p>`}
      <div class="mono small" style="background:var(--ink);border:1px solid var(--line-soft);border-radius:10px;padding:14px;min-height:110px;white-space:pre-wrap;color:#cfe3d2">${state.simLog.length ? esc(state.simLog.join("\n")) : "No simulated operations yet."}</div>
    </div></section>`;
  }

  function settingsTabHtml(r) {
    const role = myRole(r);
    const admin = canAdmin(r);
    return `
    ${admin ? "" : `<div class="readonly-note">${I.lock}<span>Only owners and admins can change settings and access. You are viewing as <strong>${esc(role || "reader")}</strong>.</span></div>`}
    <div class="about-grid">
      <section class="panel"><div class="panel-head"><h2>Repository settings</h2></div><div class="panel-body">
        <form id="repo-settings">
          <div class="field"><label for="s-desc">Description</label><textarea id="s-desc" rows="3">${esc(r.description || "")}</textarea></div>
          <div class="field"><label for="s-vis">Visibility</label>
            <select id="s-vis" ${admin ? "" : "disabled"}>
              <option value="public" ${r.visibility === "public" ? "selected" : ""}>Public — anyone signed in can read</option>
              <option value="private" ${r.visibility === "private" ? "selected" : ""}>Private — only collaborators can read</option>
            </select></div>
          <div class="field"><label for="s-license">License</label>
            <select id="s-license" ${admin ? "" : "disabled"}>
              ${["MIT", "Apache-2.0", "GPL-3.0", "BSD-3-Clause", "No license"].map((l) => `<option ${r.license === l ? "selected" : ""}>${l}</option>`).join("")}
            </select></div>
          <div class="field"><label for="s-topics">Topics (comma separated)</label><input id="s-topics" type="text" value="${esc((r.topics || []).join(", "))}" ${admin ? "" : "disabled"} /></div>
          ${admin ? `<button class="btn btn-primary" type="submit">Save changes</button>` : ""}
        </form>
      </div></section>
      <div style="display:grid;gap:16px">
        <section class="panel"><div class="panel-head"><h2>Details</h2></div><div class="panel-body"><div class="kv">
          <div class="row"><span class="k">Owner</span><span class="v">${esc(getUser(r.ownerId)?.username || "")}</span></div>
          <div class="row"><span class="k">Default branch</span><span class="v mono">${esc(r.defaultBranch)}</span></div>
          <div class="row"><span class="k">Created</span><span class="v">${fmtDate(r.createdAt)}</span></div>
          <div class="row"><span class="k">Last updated</span><span class="v">${rel(r.updatedAt)}</span></div>
          <div class="row"><span class="k">Your role</span><span class="v">${esc(role || "reader (public)")}</span></div>
        </div></div></section>
        ${role === "owner" ? `<section class="panel"><div class="panel-head"><h2 style="color:#f0958a">Danger zone</h2></div><div class="panel-body">
          <p class="muted small">Deleting a repository is permanent in this demo store. Ask the CEO before any real deletion.</p>
          <button class="btn btn-danger" id="delete-repo">Delete repository</button>
        </div></section>` : ""}
      </div>
    </div>
    <section class="panel" style="margin-top:16px"><div class="panel-head"><h2>Access & permissions</h2>
      <span class="faint small" style="margin-left:auto">owner > admin > write > read</span>
      ${admin ? `<button class="btn btn-primary btn-sm" id="add-member" style="margin-left:10px">${I.plus} Add collaborator</button>` : ""}</div>
      <div>
        ${r.members.map((m) => {
          const u = getUser(m.userId);
          return `<div class="member-row">${avatar(u, true)}
            <span><strong>${esc(u?.name || "Unknown")}</strong> <span class="faint">@${esc(u?.username || "")}</span><div class="faint small">${esc(u?.title || "")}</div></span>
            ${admin && m.userId !== me().id && m.role !== "owner"
              ? `<select data-member-role="${m.userId}" aria-label="Role for ${esc(u?.username || "")}">
                   ${["admin", "write", "read"].map((x) => `<option value="${x}" ${m.role === x ? "selected" : ""}>${x}</option>`).join("")}
                 </select>
                 <button class="btn btn-danger btn-sm" data-remove-member="${m.userId}">Remove</button>`
              : `<span style="margin-left:auto">${roleChip(m.role)}</span>`}
          </div>`;
        }).join("")}
      </div>
    </section>`;
  }

  function bindRepoBody(c, r) {
    const bp = $("#branch-pick", c);
    if (bp) bp.addEventListener("change", (e) => { state.branch = e.target.value; state.path = ""; state.file = null; state.commit = null; renderPage(); });
    $$("[data-crumb]", c).forEach((b) => b.addEventListener("click", () => { state.path = b.dataset.crumb; state.file = null; renderPage(); }));
    $$("[data-dir]", c).forEach((b) => b.addEventListener("click", () => { state.path = b.dataset.dir; state.file = null; renderPage(); }));
    $$("[data-file]", c).forEach((b) => b.addEventListener("click", () => { state.file = b.dataset.file; renderPage(); }));
    $$("[data-open-commit]", c).forEach((b) => b.addEventListener("click", () => { state.commit = b.dataset.openCommit; renderPage(); }));
    $$("[data-copy-sha]", c).forEach((b) => b.addEventListener("click", () => copyText(b.dataset.copySha, "Commit SHA copied.")));
    $$("[data-copy-text]", c).forEach((b) => b.addEventListener("click", () => copyText(b.dataset.copyText, "Copied to clipboard.")));
    $$("[data-switch-branch]", c).forEach((b) => b.addEventListener("click", () => { state.branch = b.dataset.switchBranch; state.repoTab = "code"; state.path = ""; state.file = null; renderPage(); toast(`Switched to ${state.branch}.`); }));
    $("#goto-clone")?.addEventListener("click", () => { state.repoTab = "clone"; renderPage(); });
    $("#new-branch-from-code")?.addEventListener("click", () => openNewBranchModal(r));
    $("#new-branch")?.addEventListener("click", () => openNewBranchModal(r));
    $$("[data-del-branch]", c).forEach((b) => b.addEventListener("click", () => {
      const br = r.branches.find((x) => x.id === b.dataset.delBranch);
      if (!br) return;
      const m = openModal("Delete branch?", `<p class="muted">Delete <span class="mono">${esc(br.name)}</span>? Its commits remain reachable from other branches if shared. This cannot be undone in the demo store.</p>`,
        `<button class="btn" data-x>Cancel</button><button class="btn btn-danger" data-confirm>Delete branch</button>`);
      $("[data-x]", m).addEventListener("click", closeModal);
      $("[data-confirm]", m).addEventListener("click", () => {
        if (br.name === r.defaultBranch || br.protected) { closeModal(); return toast("Default and protected branches cannot be deleted.", true); }
        r.branches = r.branches.filter((x) => x.id !== br.id);
        r.updatedAt = Date.now(); save(db); closeModal(); renderPage(); toast(`Branch ${br.name} deleted.`);
      });
    }));
    $("#back-commits")?.addEventListener("click", () => { state.commit = null; renderPage(); });
    $("#copy-file")?.addEventListener("click", () => {
      const f = treeFor(r, curBranch()).find((x) => x.path === state.file);
      if (f) copyText(f.content || "", "File contents copied.");
    });
    $("#download-file")?.addEventListener("click", () => {
      const f = treeFor(r, curBranch()).find((x) => x.path === state.file);
      if (!f) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.content || ""], { type: "text/plain" }));
      a.download = f.path.split("/").pop();
      a.click(); URL.revokeObjectURL(a.href);
    });
    const pushBtn = $("#sim-push", c), pullBtn = $("#sim-pull", c);
    if (pushBtn) {
      pushBtn.addEventListener("click", () => {
        const br = curBranch();
        const cm = {
          id: uid("c"), sha: newSha(),
          message: `Simulated push to ${br.name}`,
          body: "Created by the V1 push rehearsal. Real pushes arrive with the self-hosted Git engine.",
          authorId: me().id, timestamp: Date.now(), parents: br.headCommitId ? [br.headCommitId] : [],
          changes: [{ path: "SIMULATED-PUSH.txt", status: "added", additions: 2, deletions: 0, diff: [
            ["add", "+Simulated push via GitMyn V1 rehearsal."],
            ["add", "+Replace with real git push in the server phase."],
          ]}],
        };
        r.commits.push(cm);
        br.headCommitId = cm.id;
        br.ahead = (br.ahead || 0) + 1;
        const tree = [...treeFor(r, br)];
        if (!tree.some((f) => f.path === "SIMULATED-PUSH.txt")) {
          tree.push({ path: "SIMULATED-PUSH.txt", type: "file", size: 74, lastCommitId: cm.id, content: "Simulated push via GitMyn V1 rehearsal.\nReplace with real git push in the server phase.\n" });
        }
        r.trees[cm.id] = tree;
        r.updatedAt = Date.now();
        db.activity.unshift({ id: uid("a"), userId: me().id, text: "pushed (simulated) to", target: br.name, repoId: r.id, timestamp: Date.now() });
        save(db);
        state.simLog.push(`$ git push origin ${br.name}`, `Enumerating objects: 5, done.`, `To git.myn.local:${getUser(r.ownerId)?.username}/${r.name}.git`, `   ${cm.sha.slice(0, 7)}  ${br.name} -> ${br.name}  (SIMULATED — demo store updated)`);
        renderPage(); toast(`Simulated push recorded on ${br.name}.`);
      });
      pullBtn.addEventListener("click", () => {
        state.simLog.push(`$ git pull origin ${state.branch}`, `From git.myn.local:${r.name}`, `Already up to date. (SIMULATED — no network traffic)`);
        renderPage();
      });
      $("#sim-clear")?.addEventListener("click", () => { state.simLog = []; renderPage(); });
    }
    const settingsForm = $("#repo-settings", c);
    if (settingsForm) settingsForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!canAdmin(r)) return toast("Only owners and admins can save settings.", true);
      r.description = $("#s-desc").value.trim();
      r.visibility = $("#s-vis").value;
      r.license = $("#s-license").value;
      r.topics = $("#s-topics").value.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 8);
      r.updatedAt = Date.now(); save(db);
      renderPage(); toast("Repository settings saved.");
    });
    $$("[data-member-role]", c).forEach((sel) => sel.addEventListener("change", () => {
      const m = r.members.find((x) => x.userId === sel.dataset.memberRole);
      if (m) { m.role = sel.value; r.updatedAt = Date.now(); save(db); renderPage(); toast(`Role updated to ${sel.value}.`); }
    }));
    $$("[data-remove-member]", c).forEach((b) => b.addEventListener("click", () => {
      const u = getUser(b.dataset.removeMember);
      const m = openModal("Remove collaborator?", `<p class="muted">Remove <strong>${esc(u?.name || "")}</strong> from ${esc(r.name)}? They will lose access immediately (private repos).</p>`,
        `<button class="btn" data-x>Cancel</button><button class="btn btn-danger" data-confirm>Remove</button>`);
      $("[data-x]", m).addEventListener("click", closeModal);
      $("[data-confirm]", m).addEventListener("click", () => {
        r.members = r.members.filter((x) => x.userId !== u.id);
        save(db); closeModal(); renderPage(); toast(`${u?.username || "Collaborator"} removed.`);
      });
    }));
    $("#add-member")?.addEventListener("click", () => {
      const candidates = db.users.filter((u) => !r.members.some((m) => m.userId === u.id) && u.id !== me().id);
      const m = openModal("Add collaborator", candidates.length ? `
        <div class="field"><label for="am-user">Teammate</label><select id="am-user">
          ${candidates.map((u) => `<option value="${u.id}">${esc(u.name)} (@${esc(u.username)})</option>`).join("")}</select></div>
        <div class="field"><label for="am-role">Role</label><select id="am-role">
          <option value="read">read — can view and clone</option>
          <option value="write" selected>write — can push and create branches</option>
          <option value="admin">admin — can manage settings and access</option></select></div>`
        : `<p class="muted">Everyone in this demo workspace is already a collaborator.</p>`,
        candidates.length ? `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-confirm>Add collaborator</button>` : `<button class="btn" data-x>Close</button>`);
      $("[data-x]", m).addEventListener("click", closeModal);
      $("[data-confirm]", m)?.addEventListener("click", () => {
        r.members.push({ userId: $("#am-user").value, role: $("#am-role").value });
        save(db); closeModal(); renderPage(); toast("Collaborator added.");
      });
    });
    $("#delete-repo")?.addEventListener("click", () => {
      const m = openModal("Delete this repository?", `<p class="muted">Permanently delete <strong>${esc(r.name)}</strong>? In the real deployment this needs CEO approval and a backup bundle first.</p>`,
        `<button class="btn" data-x>Cancel</button><button class="btn btn-danger" data-confirm>Delete repository</button>`);
      $("[data-x]", m).addEventListener("click", closeModal);
      $("[data-confirm]", m).addEventListener("click", () => {
        db.repos = db.repos.filter((x) => x.id !== r.id);
        save(db); state.repoId = null; state.page = "repos"; closeModal(); renderShell(); toast("Repository deleted.");
      });
    });
  }

  function copyText(text, msg) {
    const done = () => toast(msg || "Copied.");
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); done(); } catch (e) { toast("Copy failed — select and copy manually.", true); }
    ta.remove();
  }

  function openNewBranchModal(r) {
    const from = curBranch();
    const m = openModal("Create branch", `
      <div class="field"><label for="nb-name">Branch name</label><input id="nb-name" type="text" placeholder="feature/my-change" /></div>
      <p class="muted small">Creates a new branch pointing at the head of <span class="mono">${esc(from.name)}</span> (${from.headCommitId ? r.commits.find((x) => x.id === from.headCommitId)?.sha.slice(0, 7) : "—"}).</p>`,
      `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-confirm>Create branch</button>`);
    $("[data-x]", m).addEventListener("click", closeModal);
    $("[data-confirm]", m).addEventListener("click", () => {
      const name = $("#nb-name").value.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(name) || name.includes("..") || name.endsWith("/")) return toast("Branch names: letters, numbers, . _ - / — no spaces or ..", true);
      if (r.branches.some((b) => b.name === name)) return toast("A branch with that name already exists.", true);
      const tree = treeFor(r, from).map((f) => ({ ...f }));
      const nb = { id: uid("b"), name, protected: false, headCommitId: from.headCommitId, ahead: 0, behind: 0 };
      r.branches.push(nb);
      if (nb.headCommitId) r.trees[nb.headCommitId] = tree;
      r.updatedAt = Date.now(); save(db);
      state.branch = name; state.path = ""; state.file = null;
      closeModal(); renderPage(); toast(`Branch ${name} created from ${from.name}.`);
    });
    $("#nb-name", m).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("[data-confirm]", m).click(); } });
  }

  function openNewRepoModal() {
    const m = openModal("Create repository", `
      <form id="new-repo-form">
        <div class="field"><label for="nr-name">Repository name *</label><div style="display:flex;gap:8px;align-items:center"><span class="faint mono small">${esc(me().username)}/</span><input id="nr-name" type="text" placeholder="my-project" required /></div><div class="hint">Letters, numbers, hyphens, underscores and dots.</div></div>
        <div class="field"><label for="nr-desc">Description</label><textarea id="nr-desc" rows="2" placeholder="What is this repository for?"></textarea></div>
        <div class="field"><label for="nr-vis">Visibility</label><select id="nr-vis"><option value="private">Private — only collaborators</option><option value="public">Public — anyone signed in can read</option></select></div>
        <div class="field"><label for="nr-branch">Initialize with branch</label><input id="nr-branch" type="text" value="main" /></div>
        <div class="field"><label for="nr-license">License</label><select id="nr-license"><option>MIT</option><option>Apache-2.0</option><option>GPL-3.0</option><option>BSD-3-Clause</option><option>No license</option></select></div>
        <label style="display:flex;gap:9px;align-items:flex-start;font-size:13.5px;color:var(--bone-dim)"><input type="checkbox" id="nr-readme" checked style="width:auto;margin-top:3px" /> Add a starter README.md and first commit</label>
      </form>`,
      `<button class="btn" data-x>Cancel</button><button class="btn btn-primary" data-confirm>Create repository</button>`);
    $("[data-x]", m).addEventListener("click", closeModal);
    $("[data-confirm]", m).addEventListener("click", () => {
      const name = $("#nr-name").value.trim();
      const branch = $("#nr-branch").value.trim() || "main";
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return toast("Repository name can contain letters, numbers, hyphens, underscores and dots.", true);
      if (!/^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(branch)) return toast("Invalid branch name.", true);
      if (db.repos.some((x) => x.ownerId === me().id && x.name.toLowerCase() === name.toLowerCase())) return toast("You already have a repository with that name.", true);
      const withReadme = $("#nr-readme").checked;
      const trees = {};
      let commits = []; let headId = null;
      const bid = uid("b");
      if (withReadme) {
        const content = `# ${name}\n\n${$("#nr-desc").value.trim() || "A new GitMyn repository."}\n\nCreated with GitMyn V1.\n`;
        const cm = { id: uid("c"), sha: newSha(), message: "Initial commit", body: "Created via GitMyn web UI.", authorId: me().id, timestamp: Date.now(), parents: [], changes: [{ path: "README.md", status: "added", additions: content.split("\n").length, deletions: 0, diff: content.split("\n").map((l) => ["add", "+" + l]) }] };
        commits = [cm]; headId = cm.id;
        trees[cm.id] = [{ path: "README.md", type: "file", size: new Blob([content]).size, lastCommitId: cm.id, content }];
      }
      const repo = {
        id: uid("r"), key: name.toLowerCase(), ownerId: me().id, name,
        description: $("#nr-desc").value.trim(),
        visibility: $("#nr-vis").value, defaultBranch: branch,
        license: $("#nr-license").value, topics: [], starredBy: [], watchers: 1,
        createdAt: Date.now(), updatedAt: Date.now(),
        branches: [{ id: bid, name: branch, protected: true, headCommitId: headId, ahead: 0, behind: 0 }],
        commits, trees,
        members: [{ userId: me().id, role: "owner" }],
      };
      db.repos.push(repo);
      db.activity.unshift({ id: uid("a"), userId: me().id, text: "created repository", target: name, repoId: repo.id, timestamp: Date.now() });
      save(db); closeModal();
      openRepo(repo.id);
      toast(`Repository ${name} created.`);
    });
  }

  /* ---------- boot ---------- */
  if (me()) renderShell(); else renderAuth("signin");
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
})();
