# Security Policy — GitMyn

- Never commit API keys, tokens, private keys, passwords, service-account JSONs, or raw chat archives.
- Enforce least privilege, input validation, and explicit consent for sensitive actions.
- Do not claim production-ready security before independent verification and documented evidence.

## SCM Security Requirements
- SSH key & scoped PAT authentication (hashed at rest), per-repo RBAC, audit logs.
- Branch protection rules, signed-commit support, secret-scanning pre-receive hooks.
- Sandboxed CI runners with strict network/secret isolation.
