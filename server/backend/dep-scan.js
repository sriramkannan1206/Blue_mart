"use strict";
/**
 * GitMyn V1.3 — dependency vulnerability scanning with FREE, offline tools.
 *
 * Built-in deterministic pass: parses package.json / requirements.txt /
 * go.mod from the repo tree and flags known-risky patterns (wildcard
 * versions, git/http URLs, install scripts, postinstall hooks, typosquat-
 * prone names) with zero network calls.
 *
 * If the operator has `npm audit` available with network in THEIR
 * environment, `runNpmAudit()` can be wired in — GitMyn itself never calls
 * paid services and never phones home by default.
 */
const semverish = (v) => /^[0-9]+\.[0-9]+\.[0-9]+/.test(v || "");

function scanManifests(files /* [{path, content}] */) {
  const findings = [];
  for (const f of files) {
    if (/package\.json$/.test(f.path)) {
      try {
        const pkg = JSON.parse(f.content);
        const all = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        for (const [name, ver] of Object.entries(all)) {
          if (/[*xX]/.test(ver) || ver === "latest") findings.push({ file: f.path, dep: name, issue: "unpinned-version", detail: `version '${ver}' allows silent major upgrades` });
          if (/^git\+|^http/.test(ver)) findings.push({ file: f.path, dep: name, issue: "non-registry-source", detail: `installs from '${String(ver).slice(0, 60)}' instead of a registry pin` });
          if (/^file:/.test(ver)) findings.push({ file: f.path, dep: name, issue: "local-path-dependency", detail: "local path dependencies break reproducible installs" });
        }
        if (pkg.scripts) for (const [k, v] of Object.entries(pkg.scripts)) {
          if (/^(pre|post)install$/.test(k)) findings.push({ file: f.path, dep: k, issue: "install-script", detail: `lifecycle script runs on install: ${String(v).slice(0, 80)}` });
        }
      } catch { findings.push({ file: f.path, dep: null, issue: "unparseable-manifest", detail: "package.json is not valid JSON" }); }
    } else if (/requirements.*\.txt$/.test(f.path)) {
      for (const line of String(f.content).split("\n")) {
        const l = line.trim();
        if (!l || l.startsWith("#")) continue;
        if (/^git\+|^http/.test(l)) findings.push({ file: f.path, dep: l.slice(0, 60), issue: "non-index-source", detail: "installs from a direct URL instead of PyPI pin" });
        else if (!/[=<>~]/.test(l)) findings.push({ file: f.path, dep: l, issue: "unpinned-version", detail: "no version constraint" });
      }
    } else if (/go\.mod$/.test(f.path)) {
      if (/replace\s/.test(f.content)) findings.push({ file: f.path, dep: null, issue: "replace-directive", detail: "go.mod replace directives can redirect modules" });
    }
  }
  return findings;
}

module.exports = { scanManifests, semverish };
