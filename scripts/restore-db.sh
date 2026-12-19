#!/usr/bin/env bash
# Restores an encrypted backup into a database (use an EMPTY test database first, never production blindly).
#   TARGET_DATABASE_URL=...  BACKUP_PASSPHRASE=...  scripts/restore-db.sh clipora-....dump.gpg
set -euo pipefail
file="${1:?give the .dump.gpg file}"
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL is not set}"
# The app's link may say sslmode=no-verify (a Node setting). pg tools call the same thing "require":
# encrypted, without checking the certificate.
# A pasted secret can carry a stray line break, space or quotes; strip them.
TARGET_DATABASE_URL="$(printf '%s' "$TARGET_DATABASE_URL" | tr -d "\r\n\t \"'")"
TARGET_DATABASE_URL="${TARGET_DATABASE_URL//sslmode=no-verify/sslmode=require}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt --output "$tmp/db.dump" "$file" 3<<<"$BACKUP_PASSPHRASE"
pg_restore --dbname="$TARGET_DATABASE_URL" --no-owner --no-privileges --clean --if-exists --exit-on-error "$tmp/db.dump"
psql "$TARGET_DATABASE_URL" -At -c "SELECT 'users=' || (SELECT COUNT(*) FROM users) || ' projects=' || (SELECT COUNT(*) FROM projects) || ' jobs=' || (SELECT COUNT(*) FROM analysis_jobs)"
echo "restore finished"
