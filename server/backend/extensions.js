"use strict";
/**
 * GitMyn Advanced Capability Contracts (V1.1).
 *
 * These are INTERFACE DEFINITIONS ONLY — data shapes and extension points the
 * future modules will implement against. Status is deliberately
 * "contract-defined", NOT "implemented": no endpoint, worker, or UI in this
 * build performs any of these capabilities. Advertising them as features
 * would be simulation-as-success, which the V1.1 brief forbids.
 *
 * Every contract shares two rules:
 *  1. Capabilities run server-side with scoped tokens; the frontend never
 *     sees provider/admin credentials.
 *  2. Anything that writes (review comments, scans, merges) is audit-logged
 *     in GitMyn Shield's trail (audit entries already exist in db.js).
 */

const CONTRACT_VERSION = "1.2";

const EXTENSIONS = [
  {
    id: "intelligence",
    name: "GitMyn Intelligence",
    status: "deterministic-partial",
    purpose: "V1.2: deterministic local analysis (architecture, dependency map, code index, impact, doc draft) IS implemented. AI summaries/review remain interface-only (operator-configured provider hook, no paid API by default).",
    contract: {
      inputs: ["repoId", "ref/sha", "scoped read token (repo:read)"],
      outputs: ["summary", "reviewNotes[]", "impactAnalysis"],
      guardrails: ["read-only by default", "no code writes without write-scoped approval", "all outputs attributable (model, prompt hash, timestamp)"],
    },
  },
  {
    id: "workforce",
    name: "GitMyn Workforce",
    status: "contract-defined",
    purpose: "Multi-agent coordination: task claiming, isolated workspaces/branches per agent, handover.",
    contract: {
      inputs: ["taskId", "agentId", "claimedAt"],
      outputs: ["isolated branch", "handoff record"],
      guardrails: ["one active claim per task", "agents push only to their isolated branch", "CEO-gated merge to main still applies"],
    },
  },
  {
    id: "studio",
    name: "GitMyn Studio",
    status: "contract-defined",
    purpose: "Browser IDE and ephemeral development environments per repo/branch.",
    contract: {
      inputs: ["repoId", "branch", "imageId"],
      outputs: ["workspaceUrl", "terminalSessionId"],
      guardrails: ["ephemeral containers, no shared host state", "secrets injected per-session, never baked into images"],
    },
  },
  {
    id: "shield",
    name: "GitMyn Shield",
    status: "contract-defined",
    purpose: "Security scanning (pre-receive secret scan) and the audit-log trail.",
    contract: {
      inputs: ["pushedRefs", "scanRuleset"],
      outputs: ["scanReport", "auditTrail[]"],
      guardrails: ["block known secret patterns on receive", "audit entries append-only"],
      note: "Basic append-only audit logging of control-plane actions IS implemented in V1.1 (db.audit); scanning is not.",
    },
  },
  {
    id: "quality",
    name: "GitMyn Quality",
    status: "contract-defined",
    purpose: "Automated testing and release verification hooks on PRs/pushes.",
    contract: {
      inputs: ["repoId", "sha", "workflowRef"],
      outputs: ["checkRuns[]", "attestation"],
      guardrails: ["checks report back as commit statuses", "release requires passing required checks"],
    },
  },
  {
    id: "analytics",
    name: "GitMyn Analytics",
    status: "contract-defined",
    purpose: "Engineering and project-readiness metrics from GitMyn's own event/audit data.",
    contract: {
      inputs: ["windowDays", "repoIds"],
      outputs: ["commitVolume", "reviewLatency", "readinessScore"],
      guardrails: ["aggregates only — no individual surveillance exports"],
    },
  },
  {
    id: "integrations",
    name: "Myn Ecosystem Integrations",
    status: "contract-defined",
    purpose: "Besie AI (scoped read), DeMyn (build webhooks), ReMyn (status feed), Myn Central (handover/ADR sync).",
    contract: {
      inputs: ["HMAC-signed webhook events", "scoped tokens"],
      outputs: ["delivery receipts"],
      guardrails: ["HMAC verification on every inbound webhook", "no raw transcripts or secrets leave GitMyn"],
    },
  },
];

module.exports = { EXTENSIONS, CONTRACT_VERSION };
