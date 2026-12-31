/* GitMyn V1 — demo seed data.
   SIMULATED workspace: realistic Myn ecosystem content so every V1 surface
   (auth, repos, browser, commits, branches, permissions) is exercisable.
   The real server phase replaces this store with the Git engine API. */
window.GITMYN_SEED = (function () {
  const H = 3600e3, D = 24 * H;
  const now = Date.now();
  const ts = (daysAgo, hoursAgo = 0) => now - daysAgo * D - hoursAgo * H;
  let n = 0;
  const sha = () => {
    n += 1;
    let s = "";
    const chars = "0123456789abcdef";
    let x = ((now / 1000) ^ Math.imul(n + 1, 0x9e3779b9)) >>> 0;
    for (let i = 0; i < 40; i++) {
      x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
      s += chars[(x >>> 16) % 16];
    }
    return s;
  };

  const users = [
    { id: "u_sriram", username: "sriramkannan", name: "Sriram K K", email: "sriram@myn.local", hue: 28, title: "Founder & CEO" },
    { id: "u_claude", username: "claude", name: "Claude", email: "claude@myn.local", hue: 170, title: "Technical Director" },
    { id: "u_captain", username: "captain", name: "ChatGPT (Myn)", email: "captain@myn.local", hue: 205, title: "Dev & Verification" },
    { id: "u_anya", username: "anya", name: "Anya Rao", email: "anya@myn.local", hue: 320, title: "Frontend Engineer" },
    { id: "u_rohan", username: "rohan", name: "Rohan Mehta", email: "rohan@myn.local", hue: 95, title: "Backend Engineer" },
  ];

  const C = (o) => ({ id: "c_" + sha().slice(0, 10), sha: sha(), ...o });

  const gitmynCommitsMain = [
    C({
      message: "Record V1 context retrieval report and architecture plan",
      body: "Phase 1 docs audited; Notion/GitHub connectors unavailable in this environment, so the report grounds every claim in local repo files and logs the missing access explicitly.\n\nDecision candidates stay Proposed pending CEO approval.",
      authorId: "u_sriram", timestamp: ts(0, 3), parents: [],
      changes: [
        { path: "README.md", status: "modified", additions: 4, deletions: 1, diff: [
          ["ctx", " # GitMyn"],
          ["ctx", " "],
          ["del", "-Independent source-code management platform (future GitHub replacement)."],
          ["add", "+Independent source-code management and developer collaboration platform for the Myn ecosystem (future GitHub replacement)."],
          ["add", "+"],
          ["add", "+- **V1 foundation:** auth, repos, browser, commits, branches, permissions — see `docs/V1-ARCHITECTURE.md`."],
        ]},
        { path: "docs/CONTEXT-RETRIEVAL-REPORT.md", status: "added", additions: 42, deletions: 0, diff: [
          ["add", "+# GitMyn — Context Retrieval Report (V1 Kickoff)"],
          ["add", "+"],
          ["add", "+Governance, anchors and constraints retrieved from local repo files."],
          ["add", "+Notion, GitHub and Drive connectors reported missing — nothing invented."],
        ]},
      ],
    }),
    C({
      message: "Add testing standards and cutover gates",
      body: "GitMyn does not replace GitHub for active repos until clone/push/pull conformance, RBAC isolation, webhook HMAC, backup restore drill and secret-scan checks all pass.",
      authorId: "u_claude", timestamp: ts(2, 6), parents: [],
      changes: [
        { path: "docs/TESTING.md", status: "modified", additions: 3, deletions: 1, diff: [
          ["ctx", " # GitMyn — Testing Standards"],
          ["del", "-Required before any repo cutover: clone/push/pull, RBAC, backups."],
          ["add", "+Required before any repo cutover: Git clone/push/pull conformance, RBAC isolation,"],
          ["add", "+webhook HMAC verification, backup-bundle restore drill, and secret-scan checks."],
        ]},
      ],
    }),
    C({
      message: "Initialise GitMyn governance and Phase 1 architecture brief",
      body: "Private repo, vision, governance (CEO final authority), and the core principle: never reimplement Git storage — use native git / Smart HTTP / SSH transport.",
      authorId: "u_sriram", timestamp: ts(6), parents: [],
      changes: [
        { path: "AGENTS.md", status: "added", additions: 25, deletions: 0, diff: [
          ["add", "+# GitMyn — Persistent Agent Rules"],
          ["add", "+"],
          ["add", "+- Founder & CEO: Sriram K K (final authority)"],
          ["add", "+- No secrets in Git, Notion, or shared Drive."],
          ["add", "+- ₹0 additional spend: free/open-source tiers only."],
        ]},
        { path: "docs/ARCHITECTURE.md", status: "added", additions: 13, deletions: 0, diff: [
          ["add", "+# GitMyn — Architecture (Phase 1 Draft)"],
          ["add", "+"],
          ["add", "+Do not reimplement Git storage/packfiles from scratch."],
        ]},
      ],
    }),
  ];
  gitmynCommitsMain[1].parents = [gitmynCommitsMain[2].id];
  gitmynCommitsMain[0].parents = [gitmynCommitsMain[1].id];

  const gitmynCommitsFeature = [
    C({
      message: "Prototype control-plane data layer behind API-shaped store",
      body: "Repository layer mirrors the future REST API so the Forgejo/Gitea engine swap touches one module. SIMULATED transport until the server phase.",
      authorId: "u_rohan", timestamp: ts(1, 8), parents: [gitmynCommitsMain[1].id],
      changes: [
        { path: "src/store.js", status: "added", additions: 60, deletions: 0, diff: [
          ["add", "+export const store = createStore(seed());"],
          ["add", "+// Swap for Forgejo API client in server phase."],
        ]},
      ],
    }),
  ];

  const demynCommits = [
    C({
      message: "Wire DeMyn build webhook receiver with HMAC verification",
      body: "Rejects unsigned payloads; queues build jobs for GitMyn push events.",
      authorId: "u_rohan", timestamp: ts(1, 2), parents: [],
      changes: [
        { path: "src/webhooks.ts", status: "modified", additions: 18, deletions: 4, diff: [
          ["ctx", " export async function onPush(req) {"],
          ["add", "+  if (!verifyHmac(req)) return new Response('bad signature', { status: 401 });"],
          ["ctx", "   return queueBuild(req.json());"],
          ["ctx", " }"],
        ]},
      ],
    }),
    C({
      message: "Initial DeMyn deployment pipeline skeleton",
      body: "Docker build stage + smoke test. Production rollout still gated on CEO approval.",
      authorId: "u_captain", timestamp: ts(4), parents: [],
      changes: [
        { path: "Dockerfile", status: "added", additions: 12, deletions: 0, diff: [
          ["add", "+FROM node:22-alpine"],
          ["add", "+WORKDIR /app"],
          ["add", "+CMD [\"node\", \"server.js\"]"],
        ]},
      ],
    }),
  ];
  demynCommits[0].parents = [demynCommits[1].id];

  const remynCommits = [
    C({
      message: "Status sync: surface GitMyn webhook events in ReMyn feed",
      body: "Push and PR events render in the activity timeline within one poll cycle.",
      authorId: "u_anya", timestamp: ts(3, 5), parents: [],
      changes: [
        { path: "src/feed.ts", status: "modified", additions: 9, deletions: 2, diff: [
          ["ctx", " export function renderFeed(events) {"],
          ["add", "+  return events.map(e => row(e)).join('');"],
          ["ctx", " }"],
        ]},
      ],
    }),
  ];

  const FILES = {
    gitmyn: {
      "README.md": { content: `# GitMyn\n\nIndependent source-code management and developer collaboration platform for the **Myn** ecosystem (future replacement for GitHub).\n\n- **Strategy:** Build on the **existing Git protocol** and proven open-source components instead of rebuilding Git internals from scratch.\n- **Temporary Home:** GitHub remains our active SCM until GitMyn passes parity, security, and backup audits.\n- **Myn Central Hub:** https://app.notion.com/p/446efb7d196e81e59b77d94a2ac25adc\n- **Additional Spend:** ₹0 (local/OSS first)\n\n## Planned Capabilities\n- Git hosting (public & private repos, push/pull/clone/commit)\n- Branches, pull requests, code reviews, issues, projects, releases\n- Org/team RBAC, webhooks, APIs, CI/CD runner hooks\n- Security scanning & AI-assisted code review\n- GitHub import/export and native integration with **DeMyn**, **ReMyn**, and **Besie AI**\n`, size: 912 },
      "AGENTS.md": { content: `# GitMyn — Persistent Agent Rules\n\n## Leadership & Roles\n- **Founder & CEO:** Sriram K K (final authority)\n- **Technical Director:** Claude\n- **Dev, Coordination & Verification:** ChatGPT (Myn / Captain)\n- **Primary Workspace:** Antigravity\n\n## Standing Constraints\n- **₹0 additional spend:** free/open-source tiers only.\n- **No secrets or raw transcripts** in Git, Notion, or shared Drive.\n- **Isolated branches:** never push unreviewed feature work directly to main.\n\n## Architecture Rule\nReuse the standard Git protocol and evaluate mature OSS foundations\n(e.g. Forgejo/Gitea-class) before building custom components.\n`, size: 1180 },
      "docs/ARCHITECTURE.md": { content: `# GitMyn — Architecture (Phase 1 Draft)\n\n## Core Principle\nDo **not** reimplement Git storage/packfiles from scratch.\nUse native \`git\` / Smart HTTP / SSH transport.\n\n## Options to Evaluate in Phase 2\n1. **Self-hosted OSS fork/wrapper (Forgejo/Gitea API + custom Myn UI)**\n2. **Custom control plane over bare Git repos + libgit2/git CLI**\n\n## Ecosystem Integration\n- Webhooks trigger **DeMyn** builds and **ReMyn** status sync.\n- **Besie AI** connects via scoped read-only tokens.\n- Encrypted bare-repo bundle backups to Google Drive.\n`, size: 640 },
      "docs/ROADMAP.md": { content: `# GitMyn — Roadmap\n\n| Phase | Milestone |\n| :--- | :--- |\n| Phase 1 (Now) | Vision, governance, architecture brief. |\n| Phase 2 | Evaluate OSS Git engine options. |\n| Phase 3 (MVP) | Local instance: auth, repos, push/pull, PRs/issues. |\n| Phase 4 | CI, secret scanning, AI review, GitHub import/export. |\n`, size: 420 },
      "docs/TESTING.md": { content: `# GitMyn — Testing Standards\n\nRequired before any repo cutover:\n- Git clone/push/pull conformance\n- RBAC isolation checks\n- Webhook HMAC verification\n- Backup-bundle restore drill\n- Secret-scan checks\n`, size: 260 },
      "src/worker.ts": { content: `// GitMyn V1 — static shell Worker.\nexport default {\n  async fetch(request, env) {\n    const url = new URL(request.url);\n    if (url.pathname === "/api/health") {\n      return Response.json({ ok: true, service: "gitmyn" });\n    }\n    return env.ASSETS.fetch(request);\n  },\n};\n`, size: 310 },
      "templates/handover_checkpoint.md": { content: `# Session Handover Checkpoint\n\n- **Date (UTC):**\n- **Agent / Model:**\n- **Branch / Commit SHA / PR:**\n- **Completed & Verified:** (REAL vs SIMULATED)\n- **Open Blockers / Non-Claims:**\n- **Exact Next Action:**\n`, size: 190 },
    },
    demyn: {
      "README.md": { content: `# DeMyn\n\nDeployment pipeline for the Myn ecosystem. Receives GitMyn push webhooks,\nverifies HMAC signatures, and queues builds.\n`, size: 180 },
      "src/webhooks.ts": { content: `export async function onPush(req) {\n  if (!verifyHmac(req)) {\n    return new Response("bad signature", { status: 401 });\n  }\n  return queueBuild(req.json());\n}\n`, size: 165 },
      "Dockerfile": { content: `FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nCMD ["node", "server.js"]\n`, size: 72 },
    },
    remyn: {
      "README.md": { content: `# ReMyn\n\nStatus sync and activity feed for Myn products.\nRenders GitMyn push/PR events in near real time.\n`, size: 130 },
      "src/feed.ts": { content: `export function renderFeed(events) {\n  return events.map((e) => row(e)).join("");\n}\n`, size: 85 },
    },
  };

  function buildTree(repoKey, commitId) {
    const files = FILES[repoKey] || {};
    return Object.keys(files).map((path) => ({
      path, type: "file", size: files[path].size,
      lastCommitId: commitId, content: files[path].content,
    }));
  }

  const repos = [
    {
      id: "r_gitmyn", key: "gitmyn", ownerId: "u_sriram", name: "GitMyn",
      description: "Independent Git-based source hosting for the Myn ecosystem — future GitHub replacement, built on the standard Git protocol.",
      visibility: "private", defaultBranch: "main", license: "MIT", topics: ["git", "scm", "self-hosted"],
      starredBy: ["u_claude", "u_captain"], watchers: 4, createdAt: ts(9), updatedAt: ts(0, 3),
      branches: [
        { id: "b_gm_main", name: "main", protected: true, headCommitId: gitmynCommitsMain[0].id, ahead: 0, behind: 0 },
        { id: "b_gm_feat", name: "freecode/v1-foundation-20261230", protected: false, headCommitId: gitmynCommitsFeature[0].id, ahead: 1, behind: 1 },
        { id: "b_gm_hotfix", name: "hotfix/readme-typo", protected: false, headCommitId: gitmynCommitsMain[2].id, ahead: 0, behind: 2 },
      ],
      commits: [...gitmynCommitsMain, ...gitmynCommitsFeature],
      trees: {
        [gitmynCommitsMain[0].id]: buildTree("gitmyn", gitmynCommitsMain[0].id),
        [gitmynCommitsFeature[0].id]: buildTree("gitmyn", gitmynCommitsFeature[0].id),
      },
      members: [
        { userId: "u_sriram", role: "owner" },
        { userId: "u_claude", role: "admin" },
        { userId: "u_captain", role: "write" },
        { userId: "u_rohan", role: "write" },
        { userId: "u_anya", role: "read" },
      ],
    },
    {
      id: "r_demyn", key: "demyn", ownerId: "u_sriram", name: "DeMyn",
      description: "Deployment pipeline — GitMyn webhook receiver, HMAC-verified build queue.",
      visibility: "private", defaultBranch: "main", license: "MIT", topics: ["ci", "deploy", "webhooks"],
      starredBy: ["u_rohan"], watchers: 3, createdAt: ts(14), updatedAt: ts(1, 2),
      branches: [{ id: "b_dm_main", name: "main", protected: true, headCommitId: demynCommits[0].id, ahead: 0, behind: 0 }],
      commits: demynCommits,
      trees: { [demynCommits[0].id]: buildTree("demyn", demynCommits[0].id) },
      members: [
        { userId: "u_sriram", role: "owner" },
        { userId: "u_rohan", role: "admin" },
        { userId: "u_captain", role: "write" },
      ],
    },
    {
      id: "r_remyn", key: "remyn", ownerId: "u_sriram", name: "ReMyn",
      description: "Status sync and activity feed across Myn products.",
      visibility: "public", defaultBranch: "main", license: "Apache-2.0", topics: ["status", "feed"],
      starredBy: ["u_anya", "u_captain"], watchers: 5, createdAt: ts(21), updatedAt: ts(3, 5),
      branches: [{ id: "b_rm_main", name: "main", protected: true, headCommitId: remynCommits[0].id, ahead: 0, behind: 0 }],
      commits: remynCommits,
      trees: { [remynCommits[0].id]: buildTree("remyn", remynCommits[0].id) },
      members: [
        { userId: "u_sriram", role: "owner" },
        { userId: "u_anya", role: "admin" },
        { userId: "u_captain", role: "read" },
      ],
    },
  ];

  const activity = [
    { id: "a1", userId: "u_rohan", text: "pushed to", target: "freecode/v1-foundation-20261230", repoId: "r_gitmyn", timestamp: ts(1, 8) },
    { id: "a2", userId: "u_sriram", text: "created repository", target: "GitMyn", repoId: "r_gitmyn", timestamp: ts(9) },
    { id: "a3", userId: "u_captain", text: "verified backup restore drill for", target: "DeMyn", repoId: "r_demyn", timestamp: ts(2, 1) },
  ];

  return { schema: 1, users, repos, activity, session: null };
})();
