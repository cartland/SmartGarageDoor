---
category: reference
status: active
last_verified: 2026-12-25
---
# Firebase Server Changelog

Internal release history for Cloud Functions deployments. The Android app and ESP32 firmware do not read a version from the server; this log is for the maintainer and for rollback decisions.

## Versioning

Server releases use a monotonic integer (`server/N`). No semver — each release is a deployment snapshot, not a library version. The tag itself is the identity.

## Release-line convention

Every release that reaches `main` gets an entry here. `scripts/release-firebase.sh` blocks the tag push if `## server/N` has no body. Emergency override: `--confirm-no-changelog <target-sha>`.

**Supersede pattern.** Releases that supersede an untested predecessor (bug-chase chain — a release ships broken, an attempted fix is still broken, the next attempt finally works) may **replace** the predecessor's entry with a single entry on the final release. Git log of this file preserves the original content, so archaeology is possible without cluttering the human-readable history.

Example (placeholder tag numbers — the gate looks for exact `server/<real number>` headings and the release script additionally ignores matches inside fenced code blocks):

```markdown
## server/<final>
- Fixed snooze TTL bug. (First attempts in server/<final-2> and server/<final-1> had off-by-one errors that only surfaced in production.)

## server/<prior>
- Bump Firebase Functions runtime to Node 22.
```

---

## server/42
- **`remoteButton` answers the device with only the fields it uses:** `session`, `buildTimestamp` and `buttonAckToken`. The response is an explicit list, so a field added to the stored document is not sent to the device by default.
  - **No change for the ESP32 or the apps.** The firmware reads `buttonAckToken` and ignores the rest, and the apps do not call this endpoint. An empty response when no command is stored, the ack-token handling and what is stored are all unchanged.

## server/41
- **The door state and the sensor log are no longer publicly readable.** `firestore.rules` let anyone read `eventsCurrent` and `updateAll` directly, because the web pages in `FirebaseServer/public/` query them from the browser. Those pages are no longer used, so the rules now deny every direct read and write.
  - **No change for the apps, the ESP32 or the server.** The clients go through the Cloud Functions, and the functions use the Admin SDK, which the rules do not apply to.
  - **The web pages stop loading data.** `dashboard.html`, `sensor.html` and `voltage.html` get a permission error if opened.
  - The live check after a deploy and the emulator check on every PR now expect 403 for both collections.

## server/40
- **Dependency security fixes, lockfile only.** `npm audit fix` moved the transitive packages behind 13 advisories in what gets deployed (2 critical, 6 high) to their patched releases: `proxy-addr` 2.0.8, `websocket-driver` 0.8.3, `body-parser` 1.20.9, `protobufjs` 7.6.6, `form-data` 2.5.7, `fast-xml-builder` 1.3.4, `fast-xml-parser` 5.12.2, `qs` 6.17.2, `semver` 7.8.6. `npm audit --omit=dev` now reports 0. No direct dependency in `package.json` changed, and no source changed.
  - **Likely exposure was low.** The server never reads the client IP (the `proxy-addr` advisory), and it never acts as a websocket server (most of the `websocket-driver` ones). `body-parser` is the one on a path every HTTP function uses.
  - **Left open, dev-only:** 4 advisories in the test tooling (`mocha` and its dependencies), which is not deployed. Clearing them needs `mocha` 12, a major upgrade.

## server/39
- **Every email allowlist now requires a verified email.** `verifyIdToken` proves Firebase issued the token, not that the caller owns the address in it: an email/password account can claim any address with `email_verified: false`. `getVerifiedEmail` (`controller/Auth.ts`) is now the one way a handler reads the email, used by `addRemoteButtonCommand`, `doorCommand`, `snoozeNotificationsRequest`, `buttonHealth`, `checkForOpenDoors`, `deleteOldData`, `developerAccess` and `functionListAccess`. `configFlags` already made this check and now shares the helper.
  - **No change for real users.** Every client signs in with Google, which sets `email_verified: true`. An unverified email gets the response an unlisted one already gets (403, or `enabled: false` from the two access endpoints), so there is no new wire shape.
- **A release now deploys the Firestore security rules, and proves it.** Until now the tag pipeline ran `firebase deploy --only functions`, so `firestore.rules` reached production only when someone deployed it by hand. The workflow now deploys the rules first, then the functions, then reads the live database with no credentials and fails the release unless private collections answer 403 and the two dashboard collections answer 200.
  - **Why it mattered: the live rules had never received #828.** From before that change (2026-05-14) until this release, `configCurrent/current` answered an unauthenticated Firestore REST read. That document holds `remoteButtonPushKey`, the four email allowlists and the device build timestamps. The key alone could not press the button, which also needs a Google sign-in from a listed address, and password sign-in is disabled on the project. Verified closed after this deploy (403).
  - **Operator follow-up: rotate `remoteButtonPushKey`**, since it was readable. The apps fetch it from `serverConfig` at runtime and hold it in memory only; the ESP32 does not use it.
  - `scripts/check-firestore-rules.sh` makes the same assertions against the emulator on every PR, so a rules change that opens a private collection fails CI.

## server/38
- **The open-door warning names the iOS notification category.** `getDoorNotClosedMessageFromEvent` adds `apns.payload.aps.category = DOOR_WARNING` (push-type `alert`, priority `10`), which is what lets iOS 0.3.0 show its "Snooze 1 hour" action on the warning. Nothing else about the warning changes.
  - **Additive for Android.** FCM applies the `apns` block to Apple devices only; the `android` half and the `notification` block are byte-identical. No `alert` is set, deliberately: FCM derives `aps.alert` from the `notification` block, and an explicit one would override the title and body every old app renders.
  - Pinned on both ends by `wire-contracts/fcmDoorWarning/apns_category.json`; the warning freeze test deep-equals `aps`, so a leaked `alert` or `content-available` fails it.

## server/37
- **Door-event FCM now carries the APNs background-push config — the change that lets iOS receive live door updates at all.** A data-only FCM message reaches an Apple device only when it carries `apns.payload.aps['content-available'] = 1`; the door-event message has sent `data` + `topic` + `android` and nothing else since 2021, so FCM never forwarded it to APNs and the iOS client's receive path (correct since #915) had nothing to wake for. `getFCMDataFromEvent` now also sets `apns-push-type: background` and `apns-priority: 5` (APNs **rejects** priority 10 for an alert-less payload — a delivery requirement, not a preference). No `alert`/`sound`/`badge`: a silent background wake, not a visible notification.
  - **Additive for Android.** FCM applies `android` / `apns` configs only to the platform each names; the Android half of the message is byte-identical. Verify after deploy that Android devices still receive door events — this is the primary state-sync path for every Android install.
  - **Scoped to door events only.** `EventFCM.ts` is the sole sender carrying `apns`; button-health and resolved-notification messages still don't reach iOS (deliberate — those are notification surfaces, not the state-sync path).
  - New model types (`ApnsConfig`/`ApnsHeaders`/`ApnsPushType`/`ApnsPayload`/`Aps`) written in the FCM v1 REST wire shape, matching `model/FCM.ts`'s existing convention (confirmed against firebase-admin's actual serialization — `send()` forwards the message near-verbatim). 5 new tests in `EventFCMTest.ts`, teeth-checked by deleting the `apns` assignment (fails exactly those 5).
  - Client side: iOS ships polling first (`ios/15`, 0.2.0) and moves to push-with-foreground-refresh only after device delivery is verified. Design + rollout: `docs/DOOR_UPDATE_STRATEGY.md`.

## server/36
- **Fix: `doorCommand` read the door out of the wrong level of its stored document, so it refused every command.** The reading is nested — `eventsCurrent/<buildTimestamp>` is `{ buildTimestamp, previousEvent, currentEvent: { type, checkInTimestampSeconds, … } }` — but the handler passed the whole wrapper to the gate, which reads `type` and `checkInTimestampSeconds` off the top level. Both came back `undefined`, which projects to `UNKNOWN` with a stale check-in, so **every** spoken command was answered `DOOR_STATE_UNKNOWN` regardless of where the door actually was. Live for the whole of `server/35`; the first real client call (Android 2.23.9 / Wear 0.7.1, the day they shipped) was refused this way. The failure was at least in the safe direction — it refused everything and never wrongly executed.
  - **Structural fix, not just a corrected line.** `model/SensorEventDocument.ts` now owns the `currentEvent` key and a `readCurrentEvent(doc)` reader, and `SensorEventDatabase.DATABASE.getCurrentEvent()` exposes the unwrapped reading. `getCurrentEvent` is deliberately **not** a member of the `SensorEventDatabase` interface: it is derived from `getCurrent`, so a fake installed with `setImpl` supplies raw storage only and **cannot** implement the unwrap differently from production. `EventUpdates` (the writer) and `OldDataFCM` now import the key from that one owner instead of each restating the literal.
  - **Why the tests were green the whole time, which is the real bug.** `HttpDoorCommandTest` seeded the fake with a *bare* event — the same wrong shape the reader expected — so the fixture and the defect agreed with each other and nothing else had an opinion. `OldDataFCMFakeTest` had been seeding the same fake correctly (`{ currentEvent: … }`) all along; the fake was fine, the fixture was not. Every seed in the door-command test now goes through a `seedDoor` helper that stores the production shape, and a bare seed reads back as "no event" the way production would.
  - **New round-trip contract** (`test/model/SensorEventDocumentTest.ts`): what `EventUpdates` actually writes is read back through `getCurrentEvent`, so the writer and reader can no longer drift apart silently — nothing in that test states the document shape by hand. Plus a positive control (a correctly-seeded fixture must still produce a live reading), without which a `getCurrentEvent` that returned `null` unconditionally would satisfy every refusal assertion in the suite.
  - Verified by reintroducing the defect: **7 tests fail**, including `accepts close when the door is open` and both `wire-contracts/doorCommand/` fixture comparisons. No client release needed — the phone and watch were faithfully relaying a wrong verdict.

## server/35
- **New `doorCommand` endpoint — directional open/close FOR VOICE, verdict-only, additive (no existing endpoint changes).** Takes `{"command":"open"|"close"}` and answers whether that command is actionable against the door's real state. Runs **in parallel to `addRemoteButtonCommand`** (the direction-less toggle the ESP32 polls) and does not replace it.
  - **Voice is the intended caller; screen taps are not and must not be routed here.** A spoken sentence names a direction, which is the thing this gate judges. The remote button is a toggle — one press, no direction — so the phone's tap-to-confirm and the watch's press-and-hold have nothing to validate and keep using `addRemoteButtonCommand`. Applied to a tap the gate would refuse valid presses: with the door open a tap is fine (it closes), while `OPEN` as a *command* is correctly refused as already-open. Tapping remains the primary way to work the door.
  - **It cannot move the door, structurally.** The device opens the garage by polling `RemoteButtonCommandDatabase`; `functions/http/DoorCommand.ts` never imports that database, so there is no expression it could evaluate that would reach the door, and `executed` is the literal `false` with no branch that sets it otherwise. `HttpDoorCommandTest`'s *"has no route to the door"* asserts the import is absent and carries a positive control so the scan cannot pass vacuously — verified to fail by temporarily re-adding the import. **When execution is added, re-point that test; do not delete it.**
  - **Auth is already the real auth**, mirrored from the push-button handler in the same order (config-enabled → push-key → id-token → `remoteButtonAuthorizedEmails`). A verdict is only a read, but an endpoint one commit from pressing a real garage-door button should not grow its authentication at the same moment it grows its side effect — arming it later touches only the acting code. One deliberate divergence: `verifyIdToken` is wrapped and answers 401, rather than propagating into a 500 the way the push-button endpoint's preserved quirk does.
  - **Why the server decides this:** the rule currently lives on the clients, once per platform, and has already drifted — the phone refuses on a stale check-in and the watch has no staleness signal to refuse on. The server judges staleness too (11 min, mirroring the client's `CheckInStatusMapper.STALE_THRESHOLD_SECONDS`), which is the gap the watch cannot close for itself.
  - **Decision table** is pure and separately tested (`controller/DoorCommandGate.ts`) and is pinned by a **shared** fixture, `wire-contracts/doorCommand/verdict_table.json`, because the same rule is implemented in Kotlin (`VoiceDoorStateMapper` + `VoiceCommandController.gateReason`). Open is accepted only from `CLOSED`, close only from `OPEN`, plus the stuck transits (`OPENING_TOO_LONG`/`CLOSING_TOO_LONG`) which accept close and refuse open. A test fails if a new `SensorEventType` is added without a fixture row.
  - A refused command answers **200**, not 4xx — the caller asked a well-formed question and got a real answer; 4xx is reserved for "you may not ask". No client consumes this yet.

## server/34
- **Hardening: input validation on `deleteOldData` + runtime caps on scheduled jobs** (security-audit deferred findings M7 + M1; no behavior change for well-formed requests).
  - **M7:** `httpDeleteOldData` now rejects a missing, non-numeric, non-positive, or future `cutoffTimestampSeconds` with a 400 and a specific message. Pre-M7, a missing param passed `null` into the Firestore delete queries (opaque 500), NaN was forwarded unchecked, and a huge/future value meant "delete everything". A deliberate full wipe remains expressible as `cutoff = now`. The pubsub retention path (`pubsubDataRetentionPolicy`) computes its own cutoff and is unchanged.
  - **M1:** all five scheduled functions (`pubsubCheckForDoorErrors`, `pubsubCheckForOpenDoorsJob`, `pubsubCheckButtonHealth`, `pubsubDataRetentionPolicy`, `pubsubCheckForRemoteButtonErrors`) now declare `runWith(PUBSUB_RUNTIME_OPTS)` — `maxInstances: 1`, 60 s timeout, 256 MB — a billing-safety floor mirroring the H1 HTTP caps. Scheduled jobs are periodic singletons; a long tick should queue, not fan out.

## server/33
- **Safe, permissioned config-flag endpoint + CLI (`configFlags` / `scripts/set-config-flag.sh`).** A restricted way to read and flip server boolean feature flags without the whole-doc-overwrite risk of `serverConfigUpdate` (which can clobber `buildTimestamp`/secrets/allowlists). **Auth:** a Firebase ID token (from the app's "Copy auth token", Android or iOS) whose verified email must be in a new `body.configFlagAdminAllowedEmails` allowlist (console-edited, deny-all when unset) — per-person, auditable, revocable, no shared secret. **Scope:** only a hardcoded allowlist of boolean flags may be written (`resolvedOnCloseEnabled`, `warningReplaceTagEnabled`, `resolvedNotificationPayloadEnabled`, `snoozeNotificationsEnabled`, `remoteButtonEnabled`); `buildTimestamp`, secrets, and allowlists are structurally unreachable. **Integrity:** values must be booleans; the write is a read-modify-write that changes ONLY that one field and refuses to proceed if the current config is missing `buildTimestamp`. `GET` lists flags + current values; `POST { key, value }` flips one. New function `configFlags`; no existing endpoint changed. **Operator step before first use:** add your email to `body.configFlagAdminAllowedEmails` in the Firestore console. Docs: `docs/FIREBASE_CONFIG_AUTHORITY.md`.

## server/32
- **Relaxed-A single-card notification groundwork — additive, both flags OFF by default (deploys dark, zero behavior change).** Two new live config flags on `configCurrent/current`, both fail-safe `false`:
  - `body.warningReplaceTagEnabled` → adds `android.notification.tag = "garage_door"` to the open-door **warning** so a newer warning (or the resolved) replaces its tray card instead of stacking. The tag is the only wire change frozen old apps (< 2.19.0) can observe; on conformant Android the only effect is stacking → replace-to-latest (neutral-to-improving). Guarded by a golden freeze-test that pins the rest of the warning byte-for-byte (PR #1036, #1038).
  - `body.resolvedNotificationPayloadEnabled` → sends the resolved-on-close as a **combined notification+data** message on `door_open_v2-` sharing the same tag, so a never-woken device OS-renders the all-clear and it replaces the warning in the tray. Orthogonal to `resolvedOnCloseEnabled` (both must be on). New-app-only; the data block stays byte-identical to `wire-contracts/openDoorResolved/`. HIGH delivery priority for reliable Doze arrival; the all-clear heads-up/buzzes (the HIGH "Garage door" channel importance overrides per-notification priority on Android 8+ — no server lever to quiet it, accepted). PR #1039, #1040.
- **Device gate: PASS on Pixel (2026-07-02).** Verified via the Test Notification Sandbox (`scripts/send-test-notification.sh --mode notification|combined`): a same-tag warning replacement re-alerts (→ no old-app degradation), and a warning→combined-resolved sequence collapses to one card (→ never-woken single-card works). Both flags stay `false` in production until the maintainer flips them. Full analysis, proof, and enable procedure: `docs/RESOLVED_NOTIFICATION_NO_COMPROMISE.md`.

## server/31
- **Resolved-on-close notification — server side, additive and OFF by default.** When the door closes after an open-door warning was actually sent that episode, the server now sends a **data-only** message on a new `door_open_v2-<buildTimestamp>` topic so an updated app build can show "Resolved: garage door closed — it was open for X minutes." Gated by a new live config flag `body.resolvedOnCloseEnabled` (defaults **false/off** → the server does nothing new on a close, i.e. today's behavior byte-for-byte). Flip it in the Firestore console to enable; revert is instant, no redeploy. **Purely additive:** the legacy `door_open-` topic, the state-sync (primary push-data) path, the open-door warning, and old app builds are all completely untouched. The resolved fires only if a warning was sent (decided by the dedup marker, now single-use via a `resolvedSent` flag), is anchored on the warned event's timestamp, guarded against stale markers, and wrapped so it can never break the event/state-sync path. New topic + payload pinned by `wire-contracts/openDoorResolved/` and `FcmTopicTest`. No new index, no Firestore rules change. Design: `docs/RESOLVED_NOTIFICATION_PLAN.md`.

## server/30
- **Open-door "too long" notification now retries on a failed send (reliability fix).** `sendFCMForOldData` used to write its duplicate-suppression marker *before* sending and swallow the send error, so a single dropped FCM permanently suppressed the alert for that open-door episode. The send now runs first and the marker is written only after FCM accepts the message; a failed send leaves no marker, so the every-5-min `pubsubCheckForOpenDoorsJob` retries until one succeeds. **Behavior change:** at-most-once → at-least-once — a rare post-send marker-save failure is logged loudly and may re-send a duplicate (coalesced by `collapse_key`), preferred over a silent miss. Rationale + tradeoffs in `docs/NOTIFICATION_RELIABILITY.md` (R5). PR #892.
- Removed dead code in `EventInterpreter.ts` (unused `isEventOld` helper + its duplicate `TOO_LONG_OPEN_SECONDS` constant). No behavior change. PR #894.

## server/29
- **`eventHistory` page size raised 50 → 100.** Both the default (no `pageSize`) and the maximum cap are now 100, so each page returns up to twice as many events. The 7-day window is unchanged. Purely a larger cap — wire-compatible, no client change required; a client that requests a smaller `pageSize`/`eventHistoryMaxCount` is unaffected. PR #875.

## server/28
- **`eventHistory` pagination + windowed default.** The endpoint now returns the **last 7 days of events, capped at 50** (newest first) by default, and supports **cursor pagination** into the past via an opaque `nextPageToken`. The response adds `nextPageToken` (older), `prevPageToken` (newer), and `hasMore`; a null `nextPageToken` is the end-of-history signal (covers both "no events" and "reached the oldest"). All legacy keys (`eventHistory`, `eventHistoryCount`, …) are preserved, so the change is **wire-compatible** — the live client ignores the new keys.
- **Universal default (behavior change):** the 7-day window applies to *every* non-cursor request, including the current app, the moment this deploys. A quiet door will show fewer events until the user updates to the paginating client. No wire break.
- **Backward/forward compatible deploy:** clients may send `pageSize` (new) and/or legacy `eventHistoryMaxCount` (server reads either, pageSize wins, clamped to 50). Old client + new server → windowed legacy list; new client + old server → no tokens, no load-more (graceful).
- **No new index for the core path:** the window is expressed as a range on the same field as the sort (`FIRESTORE_databaseTimestamp`), reusing the existing composite index. A new **ASC** `eventsAll` index is added to `firestore.indexes.json` for the (currently dormant) backward/`newer` direction — deploy it with `firebase deploy --only firestore:indexes` before any client pages toward the present.
- Token is `base64url({ v, bt, s, n, d })` (boundary Timestamp + direction, scoped to buildTimestamp); malformed/foreign tokens fall back leniently to a fresh first page. Shared wire-contract fixtures under `wire-contracts/eventHistory/` are loaded by both the server Mocha tests and the Android Ktor test. PR #867.

## server/27
- **Test infrastructure only — no production code change.** Adds shared FCM wire-contract fixtures so the server and Android client load the same JSON files when asserting payload shape. Files: `wire-contracts/fcmDoorEvent/payload_{closed,open,opening}.json` and `wire-contracts/fcmButtonHealth/payload_{online,offline,online_with_lastpoll}.json`; server tests (`EventFCMTest.ts`, `ButtonHealthFCMTest.ts`) `deep.equal` the loaded fixture, Android `FcmPayloadParsingTest` loads the same JSON as `Map<String, String>` and asserts the parse. A unilateral payload-key rename on either side now breaks at least one half. Shipped in PR #842.
- Deployment is functionally a no-op; tag exists to keep the deployed Cloud Functions snapshot in lockstep with `main`.

## server/26
- **New endpoint: `GET /developerAccess`.** Returns `{enabled: boolean}` based on whether the caller's verified email is in the `featureDeveloperAllowedEmails` allowlist on `configCurrent/current`. Mirrors the `functionListAccess` shape (per `docs/FEATURE_FLAGS.md`) — UI hint, not a security boundary; client-side gating is the only consumer today since Settings → Developer hosts only Diagnostics (local-only). Closes the temporary shortcut introduced in `android/196` / 2.10.2 where the Developer section was gated by `featureFunctionListAllowedEmails`. The Android client still reads the Functions allowlist for the Developer gate until the matching Android PR ships — switching the gate when no client knows the new endpoint would lock everyone out (deny-all default on missing config). Operator action required before the matching Android release: edit the Firebase console → Firestore Data → `configCurrent/current` and add a `featureDeveloperAllowedEmails: string[]` field with the same emails currently in `featureFunctionListAllowedEmails` (or whatever set should have Developer access). Empty array and missing field both deny-all but explicitly.
- **Files:** `src/functions/http/DeveloperAccess.ts` (handler, `httpDeveloperAccess` export), `src/controller/config/ConfigAccessors.ts` (new `getDeveloperAuthorizedEmails`), `src/index.ts` (register under `process.env.FUNCTION_NAME` gate). Test: `test/functions/http/HttpDeveloperAccessTest.ts` mirrors the FunctionListAccess test (9 cases covering 405 / 401 / no-email-in-token / missing-config / empty-array / allowed / denied / wire-fixture deep-equal). Wire fixtures: `wire-contracts/developerAccess/response_enabled_{true,false}.json` — same `{"enabled":bool}` shape as `functionListAccess`, deliberately not deduplicated since each endpoint is a separate contract.
- Test count: 311 → 320 (+9 new).

## server/25
- **Button-health pubsub cadence: every 10 min → every 1 min.** Worst-case OFFLINE-detection latency drops from ~10 min to ~1 min. The trigger-side ONLINE recovery (sub-second on every poll) is unchanged. Cost: ~1.4K invocations/day (was ~144), well under Cloud Functions free tier. Cannot affect device path — pubsub fires asynchronously after the device's HTTP response is on the wire.
- **`lastPollAtSeconds: number | null` added to wire response and FCM payload.** Carries the unix-seconds timestamp of the most recent device poll the server had observed when the response/FCM was assembled. For the wire response: read fresh from `RemoteButtonRequestDatabase.getCurrent()` per call, NOT denormalized into `buttonHealthCurrent` (would require ~17K writes/day per poll just to maintain a freshness counter). For the FCM payload: pulled from the same poll record the trigger/pubsub already reads for state computation (zero extra reads). Omitted from FCM data when null (bootstrap edge: pubsub flips OFFLINE on a device that has never polled); mobile parser treats missing key as null.
- **Old Android clients are forward-compat.** Production Android decode is `ignoreUnknownKeys = true`, so the new key is silently ignored on clients that haven't been updated. The Android-side OFFLINE-pill improvement that consumes the field ships in Android 2.16.6.
- **Wire-contract fixtures** (`wire-contracts/buttonHealth/response_*.json`) updated for all three success variants. The `lastPollAtSeconds` value is pinned to a fixed epoch in each fixture so the deep-equal assertion in `HttpButtonHealthTest.ts` is deterministic across runs.
- Test count: 291 → 302 (+11 new). New tests pin `lastPollAtSeconds` carries through every transition (trigger + pubsub paths), the omit-when-null FCM payload rule, and the "fresh poll vs stale state-change ts" semantics on the HTTP endpoint.
- **Why not heartbeat FCMs every minute** (the OTHER way to drive freshness): three-agent review of "every-minute heartbeat FCM" vs "transition-only FCM + tighter pubsub" converged on transition-only. Heartbeats wake the app process every minute (~1440 wake-ups/day = noticeable battery drain) for marginal UX gain on a single-device personal app. The user explicitly chose transition-only after the review.

## server/24
- **Button health detection.** Adds server-side ONLINE/OFFLINE detection for the remote-button ESP32 device. Drives the new "Remote offline" indicator pill on the Android Home tab. See `docs/BUTTON_HEALTH_ARCHITECTURE.md` for the full design.
- New collection `buttonHealthCurrent/{buildTimestamp}` (single doc per device) holding `{ state: ONLINE|OFFLINE, stateChangedAtSeconds }`. State machine has just three rows; only one constant (`ONLINE_THRESHOLD_SEC = 60`).
- New `firestoreCheckButtonHealth` Firestore trigger on `remoteButtonRequestAll/{docId}`. Fires after every device poll (~17K/day), re-reads `RemoteButtonRequestDatabase.getCurrent()` (defends against retry with stale event payload), persists state change + sends data-only FCM only on transitions. Default no-retry (`runWith` omitted) — mirrors `firestoreUpdateEvents`.
- New `pubsubCheckButtonHealth` schedule (every 10 min) drives OFFLINE detection. The trigger handles ONLINE recovery sub-second on every actual poll; pubsub only flips to OFFLINE when no fresh poll within `ONLINE_THRESHOLD_SEC`. Worst-case OFFLINE-detection latency: ~10 min (acknowledged).
- New `httpButtonHealth` cold-start endpoint for the Android client. Auth chain mirrors `httpAddRemoteButtonCommand` byte-for-byte (push key + Google ID token + email allowlist via existing `remoteButtonAuthorizedEmails`). Returns `UNKNOWN` when no `buttonHealthCurrent` doc exists yet.
- New FCM topic family `buttonHealth-<sanitized-buildTimestamp>` (data-only payloads, never visible system notification). Distinct topic builder handles the URL-encoded button buildTimestamp (since April 2021) with try/catch around `decodeURIComponent`. Replacement char `.` matches the door builder.
- **Device contract preserved byte-for-byte.** `httpRemoteButton` is unmodified — the trigger fires asynchronously after the device's HTTP response is on the wire. Trigger / pubsub / FCM failures cannot affect the device path.
- **Kill switch reuses existing `isRemoteButtonEnabled` config flag.** Setting it to `false` short-circuits all four new functions instantly without a redeploy. No new config keys.
- Test count: 250 → 291 (+41 new). Wire-contract fixtures at `wire-contracts/buttonHealth/` consumed in strict mode by both server (Mocha) and Android (commonTest); a unilateral rename fails on at least one side.
- Operational: zero impact for old Android clients (they don't subscribe to the new topic and don't call the new endpoint). New collection grows ~1 doc per device. Cost: trigger fires at button polling cadence (~17K/day) → within Cloud Functions free tier.

## server/23
- **Dependency-security release.** Bumps `firebase-admin` 13.5.0 → 13.8.0 (PR #583) and adds a top-level `uuid: "^14.0.0"` override (PR #585) so every transitive uuid in firebase-admin's `@google-cloud/storage` / `google-gax` / `gaxios` / `teeny-request` subtree resolves to 14.0.0. Together these close all 5 open Dependabot alerts (3× node-forge high, 1× uuid medium, 1× js-yaml medium — js-yaml fixed via devDep override, PR #584).
- Zero functional change. firebase-admin 13.6/13.7/13.8 release notes ship additive features only — no breaking API surface for the call patterns this server uses (`auth().verifyIdToken`, Firestore reads/writes, FCM sends). uuid v14's `v4()` API is API-compatible with the v8/v9/v11 transitive callers; the CVE was specifically about the optional `buf` parameter, not used by any google-cloud-storage internal call site.
- Test count: 250 → 250 (no new tests; the dep bumps are runtime/transitive only and existing handler/contract tests cover the surfaces).
- Operational: this is the production proof for the dependency-upgrade plan's Bucket C entries. Watch the deploy log for `✔ Deploy complete!` (silent-failure signature from `docs/FIREBASE_DEPLOY_SETUP.md`) and confirm at least one FCM door-event reaches a device within 24h.

## server/22
- New authenticated endpoint `httpFunctionListAccess` (`GET /functionListAccess`, `X-AuthTokenGoogle` → `{enabled: boolean}`). Verifies the Firebase ID token, extracts the email, checks membership against `body.featureFunctionListAllowedEmails: string[]` on `configCurrent/current`. UI hint only — `pushButton` and `snoozeNotifications` retain their independent allowlist checks (still the security boundary). PR #573.
- Per-feature email allowlist field `featureFunctionListAllowedEmails` added to the `configCurrent/current` Firestore doc, edited directly in the Firebase console (no redeploy). Missing-field default is deny-all. New accessor `getFunctionListAuthorizedEmails(config)` in `controller/config/ConfigAccessors.ts`.
- Renamed `Auth.ts:isAuthorizedToPushRemoteButton` → `isEmailInAllowlist(email, list: string[] | null)` and made it null-tolerant. Reused from all three auth-gated handlers (`pushButton`, `snoozeNotifications`, `functionListAccess`). Closes a latent crash-on-null-allowlist that the existing handlers had inherited from before the accessor pattern; behavior change is "deny instead of throw" on a missing field. New unit tests pin the null + empty cases.
- Wire-contract fixtures introduced at `wire-contracts/functionListAccess/` (`response_enabled_true.json`, `response_enabled_false.json`). Both server tests (Mocha deep-equal) and Android Ktor `MockEngine` tests load the same files — a unilateral rename on either side fails the test on at least one side. See `wire-contracts/README.md`.
- Test count: 240 → 250 (new `HttpFunctionListAccessTest.ts` covers all 9 paths + the wire-contract deep-equal; `AuthTest.ts` extended for null/empty allowlist).
- Operational: nothing in production changes until an email is added to the new allowlist field. Default state is "endpoint live, returns `{enabled:false}` for everyone." Deploy and Firestore edit are independent.

## server/21
- Documentation cleanup release. The only runtime change is in `controller/config/ConfigAccessors.ts`: the `requireBuildTimestamp` throw message now points at `docs/archive/FIREBASE_HARDENING_PLAN.md` (the doc moved during the 2026-04-24 archive reorganization, PR #533). The throw never fires in current production — config has both buildTimestamp fields populated since `server/16` — so the path-update only matters if config is ever broken in the future.
- Five other source files (`Echo.ts`, `OpenDoor.ts`, `RemoteButton.ts` HTTP + pubsub, `Snooze.ts`, `HandlerResult.ts`) had identical archive-path updates inside JSDoc/inline comments only — no runtime effect on those.
- Zero runtime behavior change versus `server/20` for any path that currently executes. The 239-test suite passes; `ConfigAccessorsTest.ts` pins the new error message via the unchanged `/FIREBASE_HARDENING_PLAN\.md.*A3/` regex (matches the new `docs/archive/...` path because the regex isn't anchored).
- Context: same 6-PR documentation maintenance plan that produced `docs/AGENTS.md`, the YAML front-matter validator, and the markdown link checker. See PRs #531-#536 for the doc-side scope.

## server/20
- Re-deploy of `server/18` after the `server/19` rollback-investigation window. Same commit tree as `server/18` — see that entry below for the full handler-testing-plan scope. Re-deploys H1-H6 extractions (14 HTTP/pubsub handlers now pure-core-tested) plus the AuthService bridge introduced in PR #514.
- Why the rollback happened: an Android user reported the Home tab stuck on "Loading" after `server/18` deployed. Root-caused as an Android-side regression unrelated to the server changes — see Android 2.4.4 CHANGELOG. A 4-agent parallel review confirmed no server regression; two agents independently identified `DoorViewModel.fetchCurrentDoorEvent`'s missing `Complete(result.data)` setter on the Success branch (PR #518). FCM pushes bypassed the bug because a state change produces a distinct StateFlow value.
- Zero runtime behavior change from `server/19`. Behavior matches what `server/18` delivered on deploy 2026-04-24T14:27 UTC.

## server/19
- **Rollback of server/18** to re-run investigation when an Android user reported a Home tab regression. Zero code change — same commit tree as `server/17`.
- Root cause later identified as Android-side (see `server/20` entry). The rollback was a cautious-first-then-investigate move, not a response to a confirmed server-side bug.
- No new runtime behavior. Firestore data untouched. Full deploy success (`✔ Deploy complete!`) at 2026-04-24T15:27 UTC.
- Retroactive entry — the release itself used `--confirm-no-changelog` because rollback speed was prioritized during the investigation window.

## server/18
- Executed `FIREBASE_HANDLER_TESTING_PLAN.md` from H1 through H6 — all 14 HTTP/pubsub handlers now have a pure `handle<Action>(input)` core + thin wrapper, unit-tested against the existing fakes. Closes the deferred handler-test work from the database refactor plan (Phase 1/2/3). Net test count +72 (167 → 239); zero new test dependencies; existing fakes sufficient.
- Zero runtime behavior change on deploy. Extraction is code-shape only — every status code, error body string, Firestore call pattern, and session/UUID generation path is byte-identical. Three quirks (behavior reviewer flagged) are deliberately preserved and pinned by tests: (a) `httpAddRemoteButtonCommand`'s missing-buildTimestamp branch still writes `save(undefined, data)` because the pre-extraction `response.status(400).send(...)` had no `return`, (b) `httpAddRemoteButtonCommand`'s `verifyIdToken` throw propagates to 500 while `httpSnoozeNotificationsRequest` catches and returns 401 — asymmetry retained, (c) `httpRemoteButton`'s asymmetric "return fresh-read on clear, return pre-save on else" split retained.
- New shared infrastructure: `src/functions/HandlerResult.ts` (`ok(...)` / `err(status, body)` for multi-status-code handlers) and `src/controller/AuthService.ts` (`EventFCMService`-shaped bridge wrapping `firebase.auth().verifyIdToken`). The AuthService shipped first in its own prep PR (#514) with a contract test and `FakeAuthService` before any handler started using it. `test/helpers/AuthTestHelper.ts#setupAuthHappyPath` seeds config + fake-auth in one call for the three auth-heavy handlers.
- Extracted handlers, by PR: H1 Echo (#504), H2 door-sensor trio http/pubsub OpenDoor + pubsub DoorErrors (#505), H3 pubsub RemoteButton errors (#506), H4 snooze-latest read + `HandlerResult<T>` introduction (#507), H5 DataRetentionPolicy (#508), H5 DeleteData (#509), H5 ServerConfig read+update (#510), H5 Events trio currentEventData/eventHistory/nextEvent (#511), H6 plan-status doc refresh (#512), H3 HTTP remoteButton poll + ack-token state-machine tests (#515), AuthService bridge prep (#514), and H3/H4 auth-heavy handlers addRemoteButtonCommand + snoozeNotificationsRequest (#516).
- Also shipped: "Inject externals via wrapper" pattern documented in `FIREBASE_HANDLER_TESTING_PLAN.md` — when a handler reads `functions.config()`, `Date.now()`, or similar framework globals, the wrapper reads them and passes plain values to the pure core (see `readServerConfigSecret` in H5, `nowMillis?` arg in `handleDataRetentionPolicy`). Service calls (Firestore, FCM, Auth) continue to use the `setImpl`-swappable bridge pattern.

## server/17
- A3 of the hardening plan: `_FALLBACK` constants removed from the 4 buildTimestamp call sites; production config is now authoritative. `resolveBuildTimestamp` (silent fallback + warn) replaced by `requireBuildTimestamp` (throws on null + error log). Cleared by `server/16`'s 24h observation window where the fallback logs stayed empty across every pubsub cycle, confirming the fallback was masking no active bugs.
- Zero runtime behavior change on deploy — production config has `body.buildTimestamp` and `body.remoteButtonBuildTimestamp` populated (verified). `requireBuildTimestamp` never throws in the current state.
- Failure mode after A3: if the config field is deleted or emptied, the affected pubsub/HTTP function errors loudly (ERROR-level Cloud Log) instead of silently continuing with a stale hardcode. Trade-off is explicit and documented.
- Docs: three-layer history of the removal — inline comment blocks at each modified file pointing at the plan doc; new "A3 — Fallback removal (history + revert)" section in `docs/FIREBASE_HARDENING_PLAN.md` with before/after code, verification checklist, and exact revert commands; the thrown error message itself includes the doc-section pointer so operators land on the right page.
- Also shipped: `FIREBASE_HANDLER_TESTING_PLAN.md` (new doc — six-phase plan for handler-body extraction to close out the deferred handler tests from the database refactor's Phase 1/2/3) and a status refresh of `FIREBASE_HARDENING_PLAN.md` mapping each phase to its shipped PR.

## server/16
- First release to actually read `buildTimestamp` values from server config — the pubsub door-sensor and remote-button jobs have been using hardcoded literals since June 2021 even though the config contained the values. After this release, changing a device ID is a config update via `httpServerConfigUpdate` rather than a code deploy.
- Zero runtime behavior change on deploy: production config has `body.buildTimestamp = "Sat Mar 13 14:45:00 2021"` (plain) and `body.remoteButtonBuildTimestamp = "Sat%20Apr%2010%2023:57:32%202021"` (URL-encoded since April 2021). The new `getRemoteButtonBuildTimestamp` accessor applies `decodeURIComponent()` so callers see the pre-refactor plain form. Both resolved strings are byte-identical to the hardcoded literals.
- Named file-local `_FALLBACK` constants in each call site preserve the old behavior if the config field ever goes missing or empty — and a warn-level Cloud Log entry is now emitted when the fallback fires, tagged with the call-site context (`httpCheckForOpenDoors`, `pubsubCheckForOpenDoorsJob`, `pubsubCheckForDoorErrors`, `pubsubCheckForRemoteButtonErrors`). `getRemoteButtonBuildTimestamp` also logs if URL-decoding throws on malformed input (returns the raw value; never crashes the job).
- `ConfigAccessorsTest.ts` (13 tests + 3 log-behavior tests) pins the production config shape byte-for-byte.
- Replaces the reverted attempt in server/15 (PR #492 read the wrong config key for the door sensor and returned the URL-encoded value verbatim for the remote button; caught before release and reverted in PR #494).

## server/15
- Release with no behavior changes. Dependency hygiene — closes Dependabot alerts #66 (`fast-xml-parser` XMLBuilder injection) and #67 (`uuid` < 14.0.0 buffer bounds).
- `uuid` direct dep bumped 8.3.2 → 14.0.0 (PR #491). Our only use is `uuidv4()` with no `buf` argument — not in the CVE vector at any version — but the bump clears the alert and the new `UuidTest.ts` pins the v4 output shape for future bumps.
- `fast-xml-parser` transitive override pinned to ≥ 5.7.0 via `package.json` overrides (PR #493). No direct usage in our code; pulled by `firebase-admin → @google-cloud/storage`. Emulator smoke test green with the override.
- `CveGuardTest.ts` adds a unit-test pattern for dependency CVE guards — one `it()` per advisory, fails if a flagged version is re-introduced. Mirrors the existing `jws` guard in `VerifyIdTokenTest.ts`.
- Also included: the revert of PR #492 (the initial A1 `buildTimestamp`-from-config attempt read the wrong config key for the door sensor and returned the URL-encoded value verbatim for the remote button; net zero runtime behavior change since the bug was caught before release). A corrected A1 will ship separately.

## server/14
- Release with no behavior changes. Refactor + test follow-up closing out the database refactor plan.
- `ServerConfigDatabase` and `SnoozeNotificationsDatabase` converted to the canonical interface + FirestoreImpl + swappable singleton pattern (PRs #485, #484). All 9 DB modules now follow the same shape; all 9 have collection-string contract tests and in-memory fakes. `ConfigAccessors.ts` extracted the pure config-payload getters (`getRemoteButtonPushKey`, `isSnoozeNotificationsEnabled`, etc.) out of the DB module.
- `OldDataFCMFakeTest.ts` adds fake-based orchestration tests for `sendFCMForOldData` (11 tests covering short-circuits, snooze integration, duplicate suppression, and save/FCM failure modes).
- **Test discovery fix:** the mocha glob in `FirebaseServer/package.json` was unquoted, so `sh` expanded it one level deep and silently skipped every test under `test/controller/fcm/*.ts`. Quoting the glob surfaced 84 existing tests that hadn't been running in CI (PR #486). All surfaced tests pass.
- Cleanup: 3 duplicate top-level test files removed (older copies of canonical versions deeper in the tree); stale `// TODO: Add Snooze option` comment removed from `pubsub/OpenDoor.ts`; bare `// TODO.` in `httpRemoteButton`'s no-ack-token branch replaced with comments documenting the actual existing behavior.

## server/13
- Release with no behavior changes. `EventFCM` refactored to the same interface + service + `setImpl` pattern used by the database modules. The `DefaultEventFCMService` produces byte-identical `firebase.messaging().send(...)` calls as the previous bare function.
- Also shipped: CI job naming standardization (gate jobs renamed with `Android` / `Firebase` prefixes; branch protection swapped via `gh api`). Internal tooling only.
- Test architecture: fakes gained single-shot `failNextX(error)` helpers; old sinon-based `EventUpdatesTest.ts` retired in favor of stricter `EventUpdatesFakeTest.ts` with 5 new failure-mode tests.

## server/12
- Release with no behavior changes. Internal refactor only — no Firestore collection or document-shape change.
- Database refactor Phase 3: centralized the `updateCurrent` / `updateAll` collection onto `UpdateDatabase` (interface + in-memory fake + contract-pinned collection names). Two inline `new TimeSeriesDatabase('updateCurrent', ...)` call sites removed (`DatabaseCleaner`, `Echo`). Dead `Database.ts` / `DatabaseTest.ts` removed.
- Added parallel `EventUpdatesFakeTest.ts` running alongside the existing sinon-based `EventUpdatesTest.ts` (test-only change, both run).

## server/11
- Release with no behavior changes. Internal refactor only — no Firestore collection or document-shape change.
- Database refactor Phase 2: centralized the `eventsCurrent` / `eventsAll` callers onto `SensorEventDatabase` (interface + in-memory fake + contract-pinned collection names). Four inline `new TimeSeriesDatabase('eventsCurrent', ...)` call sites removed.
- First release to exercise the new CHANGELOG gate in `release-firebase.sh` and the exact-match `Firebase Checks / Unit Tests` verifier in `firebase-deploy.yml`.
- CI job naming standardized: `Android Checks` / `Firebase Checks` caller prefixes, plus `Run Unit Tests` renamed to `Unit Tests` on the Firebase side.

## server/10
- Bump Firebase Functions runtime to Node 22 (production). Local dev + CI also moved to Node 22.

## server/9
- Release with no behavior changes. GitHub Actions bumped (checkout v5, setup-node v5, google-github-actions/auth v3) to support Node 24 on CI runners.

## server/8
- First Firebase release cut with the new `scripts/release-firebase.sh` script (parity with Android's `release-android.sh`).
- Added `scripts/validate-firebase.sh` local pre-push check and validation marker.
- Internal: began database-centralization refactor (Phase 0 + Phase 1a — RemoteButton databases). No external API change.

## server/7
- Release with no behavior changes. Cleaned up 16 ESLint unused-var warnings.

## server/6
- Dropped unused `googleapis` direct dependency.
- Added `qs` and `path-to-regexp` npm overrides to patch Express transitive CVEs.
- Dependabot hygiene: `fast-xml-parser` and `protobufjs` updates.
- Pinned local Node version via `FirebaseServer/.nvmrc` (Node 20).

## server/5
- Release with no behavior changes. The long-running silent-deploy-failure was diagnosed and fixed around this release by re-provisioning the deployer service account with the correct `roles/iam.serviceAccountUser` on the runtime SA. Fix lives outside the repo; this tag is the first clean deploy after it. Runbook: `docs/FIREBASE_DEPLOY_SETUP.md`.

## server/4
- Overrode transitive `jws` to 4.0.1 + 3.2.3, closing Dependabot alerts #25 and #26.
- Added `verifyIdToken` library-chain regression guard test so future `jws` / `jsonwebtoken` / `google-auth-library` bumps can't silently break auth.
- Added Firebase emulator smoke test to CI.
- Added `npm audit` warn step to Firebase CI.

## server/3
- Pinned all Firebase server dependencies to exact versions (no `^`/`~` ranges) to eliminate surprise transitive drift.
- Fixed TypeScript build errors that had accumulated on `main`.

## server/2
- Release with no behavior changes. Path-based CI skipping + gate jobs (repo-level plumbing).

## server/1
- Initial tagged release. Migrated Firebase server from tslint to ESLint.
- Added `TimeSeriesDatabase` unit test coverage and general test scaffolding.
- Repository restructure: Firebase server moved into its own directory.
