#!/usr/bin/env bash
# GitMyn backup — Forgejo dump + local-engine data dir, then encrypt.
# Usage: GITMYN_BACKUP_KEY_FILE=/path/to/age.key ./backup.sh [output-dir]
# Output: timestamped bundle. Encrypt before uploading anywhere (Drive folder
# 1wrV80BHe-3rxFCay3VQ1wHvzh0aMU-XU). The decryption key must live OFF this host.
set -euo pipefail
OUT="${1:-./backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$OUT"
BUNDLE="$OUT/gitmyn-backup-$STAMP.tar.gz"

echo "[backup] Forgejo dump (if container is running)…"
if docker ps --format '{{.Names}}' | grep -q '^gitmyn-forgejo$'; then
  docker exec gitmyn-forgejo forgejo dump --quiet --file /data/dump.sql >/dev/null 2>&1 || true
fi

echo "[backup] Archiving Forgejo data + GitMyn backend data (SQLite gitmyn.db + WAL sidecars)…"
# Includes gitmyn.db-wal/-shm if present so a pre-checkpoint backup still restores.
tar -czf "$BUNDLE" \
  server/forgejo/data \
  server/data \
  2>/dev/null || tar -czf "$BUNDLE" server/forgejo/data

if [ -n "${GITMYN_BACKUP_KEY_FILE:-}" ] && command -v age >/dev/null 2>&1; then
  PUB="$(grep 'public key:' "$GITMYN_BACKUP_KEY_FILE" | awk '{print $4}')"
  age -r "$PUB" -o "$BUNDLE.age" "$BUNDLE" && rm -f "$BUNDLE"
  echo "[backup] Encrypted bundle: $BUNDLE.age"
else
  echo "[backup] WARNING: unencrypted bundle $BUNDLE — encrypt before upload (install 'age')."
fi
echo "[backup] Done. Upload the encrypted bundle to Myn Drive backups, off-host."
