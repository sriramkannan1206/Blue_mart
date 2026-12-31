#!/usr/bin/env bash
# GitMyn restore — decrypt + extract a backup bundle, restart services.
# Usage: GITMYN_BACKUP_KEY_FILE=/path/to/age.key ./restore.sh <bundle.tar.gz|.age>
# ALWAYS rehearse on a throwaway host/container first (see server/SETUP.md §5).
set -euo pipefail
BUNDLE="${1:?Usage: restore.sh <bundle>}"
WORK="$(mktemp -d)"
case "$BUNDLE" in
  *.age)
    [ -n "${GITMYN_BACKUP_KEY_FILE:-}" ] || { echo "GITMYN_BACKUP_KEY_FILE is required for .age bundles"; exit 1; }
    age -d -i "$GITMYN_BACKUP_KEY_FILE" -o "$WORK/bundle.tar.gz" "$BUNDLE"
    BUNDLE="$WORK/bundle.tar.gz" ;;
esac
echo "[restore] Extracting $BUNDLE into $WORK …"
tar -xzf "$BUNDLE" -C "$WORK"
echo "[restore] Extracted tree:"
find "$WORK" -maxdepth 4 -type d | head -20
echo "[restore] Next (manual, deliberate):"
echo "  1. Stop services:  (cd server/forgejo && docker compose down)"
echo "  2. Copy restored server/forgejo/data and server/data into place."
echo "  3. Restart:        (cd server/forgejo && docker compose up -d)"
echo "  4. Verify: clone a repo, check users, run backend health check."
echo "  5. Record restore time + result in docs/TESTING-REPORT-V1.2.md (gate for cutover). V1.2 LocalEngine restore VERIFIED 2026-12-30 (fresh instance, repos+merged file intact)."
rm -rf "$WORK"
echo "[restore] Extraction drill complete. Nothing was overwritten automatically."
