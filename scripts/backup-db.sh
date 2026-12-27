#!/usr/bin/env bash
# Makes an encrypted copy of the app's database.
#   DATABASE_URL=...  BACKUP_PASSPHRASE=...  scripts/backup-db.sh [output-dir]
# Output: clipora-YYYY-MM-DD-HHMM.dump.gpg (AES-256). Without the passphrase the file is unreadable.
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is not set}"
# The app's link may say sslmode=no-verify (a Node setting). pg tools call the same thing "require":
# encrypted, without checking the certificate.
# A pasted secret can carry a stray line break, space or quotes; strip them.
DATABASE_URL="$(printf '%s' "$DATABASE_URL" | tr -d "\r\n\t \"'")"
DATABASE_URL="${DATABASE_URL//sslmode=no-verify/sslmode=require}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
# The file is kept in a public place, so guessing must be hopeless. Says only that it is short, never the value.
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then echo "::warning::BACKUP_PASSPHRASE is shorter than 20 characters: use a longer one"; fi
out_dir="${1:-backups}"
mkdir -p "$out_dir"
name="clipora-$(date -u +%Y-%m-%d-%H%M).dump"
umask 077
# Only the app's own tables (schema "public"); custom format restores table by table.
pg_dump --dbname="$DATABASE_URL" --schema=public --format=custom --no-owner --no-privileges --compress=6 --file="$out_dir/$name"
pg_restore --list "$out_dir/$name" > /dev/null   # fails here if the copy is damaged
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 --symmetric --cipher-algo AES256 \
  --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 \
  --output "$out_dir/$name.gpg" "$out_dir/$name" 3<<<"$BACKUP_PASSPHRASE"
rm -f "$out_dir/$name"
echo "$out_dir/$name.gpg"
