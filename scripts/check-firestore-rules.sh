#!/usr/bin/env bash
# Checks FirebaseServer/firestore.rules against a running Firestore emulator,
# as an unauthenticated caller. Every server/N release publishes that file, so
# a mistake in it reaches production without anyone opening the console.
#
# Run it inside `firebase emulators:exec`, which sets FIRESTORE_EMULATOR_HOST:
#   (from FirebaseServer/)
#   firebase emulators:exec --project demo-smoke-test --only firestore \
#     ../scripts/check-firestore-rules.sh
set -euo pipefail

: "${FIRESTORE_EMULATOR_HOST:?Run this inside firebase emulators:exec}"
PROJECT="${GCLOUD_PROJECT:-demo-smoke-test}"
BASE="http://${FIRESTORE_EMULATOR_HOST}/v1/projects/${PROJECT}/databases/(default)/documents"

# The web pages in FirebaseServer/public/ read these two directly.
PUBLIC_READ=(eventsCurrent updateAll)

# Server-only. The server uses the Admin SDK, which rules do not apply to.
# `notListedAnywhere` proves the catch-all closes a collection nobody named.
CLOSED=(
  configCurrent configAll
  updateCurrent eventsAll
  buttonHealthCurrent
  remoteButtonCommandCurrent remoteButtonCommandAll
  remoteButtonRequestCurrent remoteButtonRequestAll
  remoteButtonRequestErrorCurrent remoteButtonRequestErrorAll
  snoozeNotificationsCurrent snoozeNotificationsAll
  notificationsCurrent notificationsAll
  notListedAnywhere
)

FAILURES=0

# expect <description> <wanted status> <curl args...>
expect() {
  local what="$1" want="$2" got
  shift 2
  got="$(curl -sS -o /dev/null -w '%{http_code}' "$@" || true)"
  if [ "$got" = "$want" ]; then
    echo "PASS: $what ($got)"
  else
    echo "FAIL: $what (expected $want, got ${got:-nothing})"
    FAILURES=$((FAILURES + 1))
  fi
}

write_args=(-X PATCH -H 'Content-Type: application/json' -d '{"fields":{}}')

for c in "${PUBLIC_READ[@]}"; do
  # 404 means the rules allowed the read and the document does not exist.
  expect "anyone can read $c" 404 "$BASE/$c/probe"
  expect "nobody can write $c" 403 "${write_args[@]}" "$BASE/$c/probe"
done
for c in "${CLOSED[@]}"; do
  expect "nobody can read $c" 403 "$BASE/$c/probe"
  expect "nobody can write $c" 403 "${write_args[@]}" "$BASE/$c/probe"
done

if [ "$FAILURES" -gt 0 ]; then
  echo "firestore.rules: $FAILURES check(s) FAILED"
  exit 1
fi
echo "firestore.rules: all checks passed"
