"use strict";
/**
 * Git HTTP smart-protocol transport for LocalEngine.
 *
 * Delegates to `git http-backend` as a CGI child process — the standard,
 * battle-tested way to serve push/pull/clone over HTTPS (same mechanism
 * Gitea/Forgejo-era servers use under the hood). Authentication and
 * authorization happen in server.js BEFORE this handler runs:
 *   - clone/pull (fetch)  -> read permission required
 *   - push (receive-pack) -> write permission required
 * Credentials are Basic auth (username + password or PAT); the repo and
 * operation are extracted from the request path.
 */
const { spawn } = require("child_process");

function handleGitHttp(req, res, { reposDir, env }) {
  const child = spawn("git", ["http-backend"], {
    env: {
      ...process.env,
      GIT_PROJECT_ROOT: reposDir,
      GIT_HTTP_EXPORT_ALL: "1",
      PATH_INFO: req.gitPathInfo,
      REQUEST_METHOD: req.method,
      QUERY_STRING: req.gitQuery || "",
      CONTENT_TYPE: req.headers["content-type"] || "",
      // V1.3: tell the pre-receive hook who is pushing (server-derived, not client-supplied).
      GITMYN_PUSHER: req.gitPusher || "",
      ...(env || {}),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  let headerBuf = Buffer.alloc(0);
  let headerDone = false;
  let status = 200;
  const headers = {};

  child.stdout.on("data", (chunk) => {
    if (headerDone) { res.write(chunk); return; }
    headerBuf = Buffer.concat([headerBuf, chunk]);
    const idx = headerBuf.indexOf("\r\n\r\n");
    if (idx === -1) return;
    const headText = headerBuf.slice(0, idx).toString("utf8");
    for (const line of headText.split("\r\n")) {
      const [k, ...rest] = line.split(":");
      const v = rest.join(":").trim();
      if (/^Status$/i.test(k)) status = parseInt(v, 10) || 200;
      else if (k) headers[k] = v;
    }
    headerDone = true;
    res.writeHead(status, headers);
    const rest = headerBuf.slice(idx + 4);
    if (rest.length) res.write(rest);
  });
  child.on("error", () => { if (!res.headersSent) res.writeHead(500); res.end("git http-backend unavailable"); });
  child.on("close", () => { if (!res.writableEnded) res.end(); });
  req.pipe(child.stdin);
}

module.exports = { handleGitHttp };
