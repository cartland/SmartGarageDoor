#!/usr/bin/env bash
# Asserts what FirebaseServer/firestore.rules promises to a caller with no
# credentials, by asking over plain REST the way a stranger would.
#
# Usage: check-firestore-rules.sh <documents-base-url>
#   Emulator: http://127.0.0.1:5050/v1/projects/<project>/databases/(default)/documents
#
# Runs against the Firestore emulator in firebase-ci-checks.yml, so a change
# to firestore.rules that opens a private collection fails the PR. The
# emulator database is empty: a read the rules allow answers 200 for a
# collection list and 404 for a missing document, a read they deny answers
# 403 either way.
set -euo pipefail

BASE="${1:?usage: check-firestore-rules.sh <documents-base-url>}"
FAILED=0

expect() { # <path> <expected-status> <what it proves>
  local status
  status="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/$1" || true)"
  if [ "$status" = "$2" ]; then
    echo "rules: ok   $1 -> $status ($3)"
  else
    echo "rules: FAIL $1 -> '$status', expected $2 ($3)"
    FAILED=1
  fi
}

# Private: the server config (push key, allowlists, device build timestamps).
expect "configCurrent/current" 403 "server config is private"
expect "configCurrent?pageSize=1" 403 "server config cannot be listed"
expect "configAll?pageSize=1" 403 "config history is private"
# Private by default: everything the rules do not name.
expect "eventsAll?pageSize=1" 403 "collections are private by default"
expect "remoteButtonCommandCurrent?pageSize=1" 403 "button commands are private"
expect "snoozeNotificationsCurrent?pageSize=1" 403 "snooze state is private"
# Public read: the two collections the web dashboard reads directly.
expect "eventsCurrent?pageSize=1" 200 "the web dashboard can read the door state"
expect "updateAll?pageSize=1" 200 "the web dashboard can read sensor updates"

# No anonymous writes anywhere, including the publicly readable collections.
write_status="$(curl -s -o /dev/null -w '%{http_code}' -X PATCH \
  -H 'Content-Type: application/json' -d '{"fields":{}}' \
  "$BASE/eventsCurrent/rules-check" || true)"
if [ "$write_status" = "403" ]; then
  echo "rules: ok   write eventsCurrent/rules-check -> 403 (no anonymous writes)"
else
  echo "rules: FAIL write eventsCurrent/rules-check -> '$write_status', expected 403 (no anonymous writes)"
  FAILED=1
fi

exit "$FAILED"
