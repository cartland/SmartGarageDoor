---
category: reference
status: active
last_verified: 2026-04-24
---
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Agents new to this repo:** see [`docs/AGENTS.md`](docs/AGENTS.md) for the documentation contract (categories, front-matter, source-of-truth map). This repo is designed for collaboration with multiple AI agents over time; docs are load-bearing.

## Project Overview

Smart Garage Door is an IoT system with three main components:
- **ESP32 Firmware** (GarageFirmware_ESP32/): FreeRTOS-based hardware control with sensor monitoring and relay control
- **Firebase Server** (FirebaseServer/): TypeScript serverless functions handling all business logic
- **Android App** (MobileGarage/): Kotlin/Compose mobile app with MVVM architecture

Two more clients share MobileGarage's KMP modules: the **iOS app** (MobileGarage/iosApp/, SwiftUI over `:iosFramework`) and the **Wear OS app** (MobileGarage/wearApp/, Compose for Wear M3 — a single hero screen; see [`docs/WEAR_OS.md`](docs/WEAR_OS.md)).

**Key principle**: Server handles all critical business logic. Clients (hardware and mobile) are kept simple.

## Build Commands

### Android App (MobileGarage/)
> The Gradle wrapper lives at `MobileGarage/gradlew`, and `cd` is hook-blocked. From the repo root (where you run everything) invoke Gradle as **`MobileGarage/gradlew -p MobileGarage <task>`** — there is no root `./gradlew` (the `./gradlew` shown below assumes the `MobileGarage/` working dir). Most work goes through `scripts/validate.sh` / `scripts/generate-ios-screenshots.sh`, which wrap this for you.
```bash
# Debug builds
./gradlew assembleDebug
./gradlew test
./gradlew connectedDebugAndroidTest

# Release builds (requires encrypted secrets)
export ENCRYPT_KEY="SecretPassphrase"
release/decrypt-secrets.sh
./gradlew assembleRelease
release/clean-secrets.sh

# Code quality
./gradlew lint
./gradlew ktlintCheck
```

### Firebase Server (FirebaseServer/)
```bash
# Development cycle (uses the Node version in FirebaseServer/.nvmrc = 22)
./scripts/firebase-npm.sh install
./scripts/firebase-npm.sh run build   # lint + tsc
./scripts/firebase-npm.sh run tests   # mocha (sets NODE_OPTIONS to disable native strip-types)
./scripts/firebase-npm.sh run lint

# Local development
firebase serve --only functions
firebase emulators:start

# Deployment
firebase deploy --only functions
```

`scripts/firebase-npm.sh` auto-sources nvm and switches to the Node version in `FirebaseServer/.nvmrc`, then forwards args to `npm --prefix FirebaseServer`. `scripts/validate-firebase.sh` does the same auto-switch before running the full validation. Manual `nvm use` is not needed.

**Mocha glob + Node strip-types pitfalls — both now enforced.** `validate-firebase.sh` asserts that the `tests` script in `FirebaseServer/package.json` (a) single-quotes the glob `'test/**/*.ts'` (PR #486 — unquoted glob silently skipped 84 tests for months because sh's `**` degrades to `*` without globstar) and (b) pins `NODE_OPTIONS='--no-experimental-strip-types'` (Node 22.18+/24 native strip-types breaks `import * as admin from 'firebase-admin'` under mocha+ts-node). If either assertion fails, the message explains the why; don't unquote the glob and don't drop the env var.

<!-- not-actively-maintained: ESP32 firmware build/deploy docs are out of primary documentation scope (focus is Android + Firebase server). See GarageFirmware_ESP32/README.md for active firmware guidance. -->

### ESP32 Firmware (GarageFirmware_ESP32/)
```bash
# Setup and configuration
idf.py menuconfig      # Configure WiFi credentials and server settings

# Build and deploy
idf.py build
idf.py flash
idf.py monitor         # View serial output

# Component testing with fakes
idf.py menuconfig      # Enable fake implementations for testing
```

## Architecture Patterns

### Server-Centric Design
- ESP32 reports raw sensor data; server interprets door state changes
- Android displays server-computed door status
- All business logic (event interpretation, notifications, error detection) lives on server
- Enables feature updates without client changes

### Android Clean Architecture
- **Domain module** (`domain/`): Pure Kotlin types and repository interfaces — no Android deps
- **Data module** (`data/`): Pure Kotlin data source interfaces (`LocalDoorDataSource`, `NetworkDoorDataSource`, etc.) — abstracts Room/Ktor
- **UseCase module** (`usecase/`): Shared business logic in `commonMain` — `ButtonStateMachine`, fetch/push/snooze use cases. Also hosts all 5 ViewModels post-Phase 27–30.
- **ViewModels** (in `usecase/`): `DoorViewModel`, `AuthViewModel`, `RemoteButtonViewModel`, `AppLoggerViewModel`, `AppSettingsViewModel` — delegate to UseCases
- **Repositories** (impls in `data/`, interfaces in `domain/`): `DoorRepository`, `AuthRepository`, `RemoteButtonRepository`, `SnoozeRepository`, `DoorFcmRepository`, `ServerConfigRepository`, `AppLoggerRepository`, `AppSettingsRepository` — `PushRepository` was split into `RemoteButtonRepository` + `SnoozeRepository` in #203
- **Typed errors**: `AppResult<D, E>` and `NetworkResult<T>` with sealed error types — exhaustive `when`, no `else`. See ADR-010, ADR-011
- **Platform bridges**: `AuthBridge`, `MessagingBridge` decouple Firebase SDK — enables unit testing and future iOS
- **DI**: kotlin-inject (`AppComponent`) — Hilt fully removed. See `MobileGarage/docs/archive/DI-MIGRATION.md`
- **Local storage**: Room database with offline-first caching
- **Network**: Ktor HTTP client + kotlinx.serialization, `NetworkResult<T>` at data source boundary

<!-- not-actively-maintained: ESP32 component architecture is reference-only. See GarageFirmware_ESP32/README.md for current firmware structure. -->

### ESP32 Component Architecture
```
Components:
├── garage_hal/          # Hardware abstraction layer
├── door_sensors/        # Sensor management with debouncing
├── button_token/        # Secure button press protocol
├── wifi_connector/      # WiFi connectivity management
└── garage_http_client/  # HTTPS communication with cert validation
```

### Firebase Functions Organization
```
HTTP Functions:     Handle client requests (door status, button presses)
Pub/Sub Functions:  Scheduled tasks (error checking, notifications, cleanup)
Firestore Functions: Event-driven processing on data changes
```

## Testing Approaches

### Android
- Unit tests: JUnit + Mockito for ViewModels/Repositories
- UI tests: Compose testing framework
- Performance: Baseline Profiles + Macrobenchmarks

### Firebase Server
- Unit tests: Mocha + Chai with TypeScript
- Integration tests: Event processing and FCM functionality
- Type safety: Full TypeScript coverage

### ESP32 Firmware
- Configurable fake implementations via menuconfig
- Component-level testing without hardware dependencies
- Hardware-in-the-loop testing for validation

## Security Architecture

### Authentication Flow
1. Android: Google Sign-In → Firebase Auth token
2. Server: Token validation + user allowlist verification  
3. ESP32: Button token protocol prevents unauthorized button presses

### Secrets Management
- **Android**: GPG-encrypted local.properties with automated decrypt/encrypt scripts
- **Firebase**: Environment variables and server configuration endpoints
- **ESP32**: Menuconfig for development, NVS storage for production

## Development Workflow

### Local Validation
Run `./scripts/validate.sh` before pushing. It mirrors CI: spotless (all modules), lint, unit tests (3 variants), domain tests, debug build, screenshot test compilation, instrumented test compilation, and Room schema drift check. Writes a validation marker so the git-guardrails hook can warn on stale pushes.

The `compileDebugAndroidTestKotlin` step (added after #604) catches signature-breaking changes to public Composables that `androidTest/` sources call — these used to slip past pre-submit because validate.sh didn't compile that source set, then surface only in the post-merge instrumented-tests job. Running the test rules still requires a device; the compile step does not.

**Always run `validate.sh` end-to-end before the FIRST push of any PR**, especially when the PR touches: a `domain/` interface (any new method ripples to `test-common` fakes), DI wiring (`AppComponent.kt`), theme / colors (the `checkHardcodedColors` lint), VM ↔ UseCase boundaries (the `checkLayerImports` lint), or anything in `theme/`, `usecase/`, or `data-local/`. Substituting `:androidApp:assembleDebug` + `generate-android-screenshots.sh` is faster but **misses three categories of checks**: (a) custom architecture lints (`checkLayerImports`, `checkHardcodedColors` — androidApp AND wearApp since strategy 4.4 — `checkNoLiteralDoorDurations`, `checkSingletonCaching`, `checkPreviewCoverage`, `checkNoBareTopLevelFunctions`, `checkNoLocalConfigurationDimensionReads`, `checkNoRawSafeDrawingPaddingValues`, `checkAuthStateProjection`) only run as part of validate.sh; (b) `:test-common` compile across variants — `assembleDebug` doesn't fully compile the test source sets that depend on `test-common`, so adding a method to a `domain` interface breaks fakes silently until you compile a test target; (c) `:usecase:testDebugUnitTest` (catches breaking constructor changes in fakes / test builders). Skipping validate to "ship fast" is net slower for any PR that crosses these boundaries — `android/234` (2.16.20) burned three CI cycles + a hotfix because each round of CI failures was a different latent issue, and validate.sh would have surfaced all of them in one local round.

**Reading validate.sh output: trust the printed `FAIL` / `PASS` markers, not the runtime's exit-code summary.** validate.sh runs checks sequentially and stops at the first failure, but the wrapper does NOT always propagate Gradle's non-zero exit code upstream — the BACKGROUND TASK notification can report `exit code 0` while the printed output actually says `[FAIL] hardcoded colors`. Always grep / scan the output for `FAIL` and `BUILD FAILED` before treating a validate run as green. The release script reads the validation marker file (which is written only on full success) so the marker is authoritative for release-time gating, but for "did my push pass" you must read the output.

**Be on the PR branch when validating, not main.** Common foot-gun: PR fails CI → switch to main to investigate → run validate locally → "passes" → confused why CI fails. validate.sh on main validates main, which doesn't include the PR's changes. Always `git checkout <pr-branch>` first.

### Repo-wide renames / bulk search-replace

Drive the file list with **`git grep -l`** / `git ls-files`, **NOT `rg`** — `rg` skips dotfiles and dot-directories by default (no `--hidden` flag), so it silently omits `.github/` (CI workflows, actions, dependabot), `.claude/` (hooks, skills, settings), and `.gitignore`. Those are exactly the load-bearing files a rename must update; missing them ships broken CI that PR checks can't always catch. Empirical: the `AndroidGarage → MobileGarage` rename (#1032) — the first `rg -l0 | xargs sed` pass reported "0 remaining" but had skipped all 21 hidden files (every workflow + the hooks + `.gitignore`); `git grep -l` surfaced them. Verify completeness with **`git grep <oldname>`** afterwards (expect zero, modulo intentional keeps like a historical-path fallback). Note: `git mv <dir> <newdir>` also moves gitignored/untracked contents (e.g. `local.properties`, `Secrets.local.xcconfig`) along with the tracked files, so local builds keep working with no manual step.

### Two door-view fences (strategy 4.4)

- **`checkHardcodedColors` scans `wearApp` too.** Until 2026-09-29 it scanned `androidApp/src/main/java` only (which already includes the widget package), so the watch's Kotlin-only colours were checked by nobody. Extending it found exactly one real literal — `WearGarageIcon`'s default colour, now `WearDoorColors.forPosition(doorPosition)` — and three files that define colours on purpose and are allowed by name: the Wear `GarageDoorCanvas.kt` (same name as the phone's, same reason), `WearRingColors.kt` and `WearDoorColors.kt`. iOS remains unlinted for colours (`GarageColors.swift` is the theme by convention).
- **The door's slide duration may not be a literal in a door view.** `DoorAnimation.ANIMATION_DURATION_SECONDS` is the shared spec (`docs/UI_FIDELITY_TIERS.md` § animation, layer 1); `checkNoLiteralDoorDurations` (buildSrc `DoorDurationLiteralCheckTask`, in `validate.sh`) refuses a number handed to `tween(` / `durationMillis =` / `Duration.ofSeconds(` in `GarageIcon.kt`, `AnimatableGarageDoor.kt` and `WearGarageIcon.kt`, and `scripts/check-ios-door-duration-literals.sh` (validate-ios.sh + ios-ci.yml) refuses one in `.linear(duration:` in the Swift door view. Both are explicit file lists with two scope-sanity rules — each file must still animate and must reference `DoorAnimation` — so a moved or de-animated door view fails loudly instead of leaving the list stale. Spring settles and eases are deliberately outside: the doc calls their feel Tier-3 native taste.

### Read the library's own KDoc before hand-rolling a platform workaround

**Download the sources jar from Google Maven and grep it.** The AARs in the
Gradle cache carry no KDoc, and `javap` gives signatures without the prose that
usually contains the answer. Sources are one `curl` away and are the
authoritative statement of what an API is for:

```bash
B=https://dl.google.com/dl/android/maven2/androidx/wear/compose
curl -sfL "$B/compose-material3/1.6.2/compose-material3-1.6.2-sources.jar" -o /tmp/m3-src.jar
unzip -oq /tmp/m3-src.jar -d /tmp/m3 && grep -rn "roundScreen\|clipped" /tmp/m3
```

(Same URL shape for any AndroidX artifact: `…/maven2/<group as path>/<artifact>/<version>/<artifact>-<version>-sources.jar`.)

**Why this is a rule and not a tip.** On 2026-07-31 a round-screen clipping bug
on the watch was "fixed" twice by hand — first by narrowing every list row
(which made the common case worse), then by reserving `0.35 × screen height` at
the end of the list with a `BoxWithConstraints`. The library had
`Modifier.minimumVerticalContentPadding` all along, whose KDoc names the exact
symptom — *"to avoid the item being clipped by edges of a round screen"* — and
Material 3 publishes the value to pass it
(`ButtonDefaults.minimumVerticalListContentPadding`, 0.23 × screen height). Two
releases were spent arriving at a worse version of something already shipped in
the dependency. **If a platform problem feels like it needs a magic constant,
that constant probably has a name in a `*Defaults` object.**

Two corollaries worth knowing:

- **`javap` still answers the visibility question the sources cannot.** Kotlin
  `internal` compiles to `public` in bytecode, so an API can look reachable in
  javap output and be rejected by the compiler (`PaddingDefaults`,
  `SurfaceTransformation.applyContentTransformation`). Read sources for intent,
  compile for access.
- **A grep that returns zero over `.class` files may be lying.** `grep -rl` skips
  binaries silently; use `grep -rla`. Run a positive control (something you know
  is present) before trusting a zero result — the same vacuous-pass family as the
  Konsist `file.name` and POSIX-ERE `\b` traps.

### Instrumented Tests
Run `./scripts/run-instrumented-tests.sh` when changing Room entities/DAOs, DI wiring (AppComponent), navigation, or Activity lifecycle code. Requires a connected device or emulator. Not part of `validate.sh` (too slow for every run). A git hook warns on push when these files are changed.

### CI Architecture

**Android:**
- **Pre-submit** (`ci.yml` → `ci-checks.yml`): Runs on PRs. Gate job `Android CI Complete` is the required status check.
- **Post-merge** (`ci-post-merge.yml` → `ci-checks.yml` + instrumented tests): Runs on push to main. Auto-creates GitHub issue on failure (`ci-failure/post-merge`), auto-closes on fix with flakiness detection.

**Firebase** (mirrors Android):
- **Pre-submit** (`firebase-ci.yml` → `firebase-ci-checks.yml`): Runs on PRs. Gate job `Firebase CI Complete` is the required status check.
- **Post-merge** (`firebase-ci-post-merge.yml` → `firebase-ci-checks.yml`): Runs on push to main. Auto-creates GitHub issue on failure (`ci-failure/firebase-post-merge`), auto-closes on fix.
- The `firebase-deploy.yml` `verify-ci` step matches the check-run named `Firebase Checks / Unit Tests` exactly. That's the name produced by the reusable workflow when called via the `Firebase Checks` caller job (see `firebase-ci.yml`).

**Docs-only fast path (Android + Firebase):**
- When every changed file matches `**/*.md`, `docs/**`, `.claude/**`, `LICENSE`, `.gitignore`, or `MobileGarage/distribution/whatsnew/**`, the `checks` reusable workflow is skipped and the gate jobs post success in ~20–30s.
- Mixed PRs (docs + code) take the full pipeline. Anything under `.github/**` or `scripts/**` is NOT docs — workflow and script edits still trigger full CI.
- Rule: skip CI only when the change cannot affect what CI verifies.
- The `Script unit tests` required check is a separate always-run workflow (no `paths:` filter), so it **does** run on docs-only PRs too — a fast ~6s gate, not part of the skipped `checks` workflow.

**Renaming a branch-protection-required gate job (ordering rule):**
- `Android CI Complete` (Android pre-submit) and `Firebase CI Complete` (Firebase pre-submit) are listed in branch protection's required status checks. Their names cannot be changed in a single PR without stalling every subsequent PR.
- Correct order: (1) PR adds a new gate job alongside the old one (both run); (2) wait for the new check-run to appear on a completed PR; (3) `gh api repos/:owner/:repo/branches/main/protection/required_status_checks/contexts --method PUT --input <(echo '["<new name>","<other required>"]')` — swaps the required contexts; (4) follow-up PR deletes the old gate job.
- **NEVER delete the old gate job before removing it from required contexts.** Reverse order leaves branch protection expecting a check-run no workflow produces, which blocks every PR. Recovery is re-adding the old context via the same `gh api` call.
- This was used to rename `CI Complete` → `Android CI Complete` in PRs #474 + #475.

**Required status checks (branch protection):** `Android CI Complete`, `Firebase CI Complete`, `Script unit tests` (added 2026-06-09), and `Doc front-matter` (added 2026-06-11 — `.github/workflows/doc-frontmatter.yml` runs `scripts/check-doc-frontmatter.sh` on every PR; closes the gap where the AGENTS.md front-matter contract was only enforced by `validate.sh` at release time). Read/modify the list with `gh api repos/cartland/SmartGarageDoor/branches/main/protection/required_status_checks/contexts` — GET to read, `--method PUT --input <file>` to replace (PUT replaces the **whole** list, so include every context you want kept; write the bare JSON array to a temp file to avoid `$(...)`/`<(...)` in the command).

**A path-filtered workflow must NEVER be a required check.** A required check that uses `on: { pull_request: { paths: [...] } }` simply does not run on a PR touching none of those paths — its context then sits in `Expected`/pending forever and the PR can never merge. Before promoting any check to a required context: remove its `paths:` filter so it runs (and concludes) on *every* PR, and add `timeout-minutes` so a stuck runner fails fast instead of blocking for the 6h default. `Script unit tests` (`.github/workflows/scripts-tests.yml`) is the canonical example — it runs `node --test` on the `.github/scripts/` Node scripts on every PR (~6s, no deps) precisely so it's safe as a required gate. Verified before promoting by opening a docs-only PR and confirming the check still ran (#864 → throwaway verify PR #865 → promote, 2026-06-09).

**Node scripts under `.github/scripts/` have unit tests.** Pure logic lives in `lib/*.mjs` (no I/O, deps injected) with `*.test.mjs` beside it; `scripts-tests.yml` runs them. Target tests by glob (`node --test '.github/scripts/**/*.test.mjs'`) — `node --test <dir>` would also import the non-test `.mjs` entry points (which pull in `googleapis`) and fail with `MODULE_NOT_FOUND`.

**Cross-platform string parity is a required check (strategy 4.1, ADR-035).** `MobileGarage/string-parity.json` is a curated map of shared decisions whose WORDS must agree wherever the surface exists — the six `DoorHeadline` words, `Connecting…` / `No signal`, the glance `Not confirmed`, the snooze sheet's title, options and four failure sentences. Each entry names the Android and Wear `<string name>` and the iOS `Localizable.xcstrings` key (which IS the English text); a platform without the surface is left out, and an entry must still name two. `.github/scripts/string-parity.test.mjs` (pure logic in `lib/string-parity.mjs`) loads the three real files on every PR under the always-run `Script unit tests` gate and fails on a differing word or a missing key, with positive controls for both and a scope-sanity floor on how many strings the parsers saw. **Add an entry when a shared decision's words land on a second platform** (T22's "Snooze 1 hour" is the next candidate once its iOS key merges). The check compares English source text only — translations are out of scope, and so are platform-specific vocabularies the strategy deliberately keeps apart (the complication's seven-character words, Wear's "Sensors").

**Spacing tokens are pinned the same way (strategy 4.5).** `MobileGarage/spacing-parity.json` pairs each spacing ROLE with the token that carries it per platform — `Spacing.Screen` / `GarageSpacing.screen`, `Spacing.BetweenItems` / `betweenItems`, `Spacing.ListVertical` / `listVertical`, `Spacing.Tight` / `WearSpacing.Tight` / `tight`, `CardPadding.Standard` / `card`, `ContentWidth.Standard` / `contentWidth` — and `.github/scripts/spacing-parity.test.mjs` (pure parsers in `lib/spacing-parity.mjs`: `val Token = N.dp` or `PaddingValues(N.dp)` by enclosing `object`, and `static let name: CGFloat = N`) fails any PR where the numbers differ or a token is missing, with positive controls and a scope-sanity floor. The watch now has `WearSpacing.kt` — deliberately short (`Tight` only): the watch leans on Wear Material 3's own list, button and round-screen paddings for nearly everything, so the file holds only the gaps the watch draws itself, and it is not a copy of the phone's waiting to be filled in. Add a pair when a role gets a token on a second platform.

**Screenshot generation**: Use `./scripts/generate-android-screenshots.sh` (never run screenshot Gradle tasks directly — hooks block this).

**Conflict on `SCREENSHOT_GALLERY.md` or `PREVIEW_COVERAGE.md` during rebase**: both files are *generated* by `./scripts/generate-android-screenshots.sh`. Don't try to merge by hand — the deterministic resolution is regenerate.
```bash
git checkout --ours MobileGarage/screenshots/SCREENSHOT_GALLERY.md
./scripts/generate-android-screenshots.sh
git add MobileGarage/screenshots/SCREENSHOT_GALLERY.md
git rebase --continue
```
`git checkout --ours` clears the conflict in the working tree; the regen produces the canonical merged content from current sources. Hit this resolving PR #675 against PR #674 — both PRs had added screenshot tests, and the gallery line ordering conflicted.

**Preview coverage is enforced.** `checkPreviewCoverage` (in `validate.sh`) scans `androidApp/src/main/` for `@Preview`-annotated `*Preview` Composables and fails the build if any aren't imported by a screenshot-test source under `androidApp/src/screenshotTest/`. The current report is committed at `MobileGarage/screenshots/PREVIEW_COVERAGE.md`. If a preview shouldn't be screenshot-tested, mark it `private` — the import-based detection naturally excludes it. Adoption motivation: PR #623 → #625 added 4 new `TitleBarCheckInPill*` previews that no test imported, so the framed README screenshot diverged from production for two PRs in a row before the gap was noticed.

**Screenshot tests live in the app module (`androidApp/src/screenshotTest/`), and that is load-bearing (strategy 4.8, 2026-09-29).** From ~June to September every local regen produced blank ~15 KB PNGs, written off as an environment quirk to "discard and move on"; the cause was the separate `android-screenshot-tests` library module. The Preview Screenshot Test Engine builds its resource table from the module under test, and a library depending on `:androidApp` never receives the app's resources — the app's baked `R.string` IDs (`string` is type `0x10` in the app's table; the library's table put `string` at `0x0e` and held none of the app's strings at all) resolved nowhere, every `stringResource` threw `Resources$NotFoundException: Could not resolve resource value: 0x7F10xxxx`, and Layoutlib painted the canvas empty. Moved into the app module, a render of the components class reproduced the committed references byte for byte wherever the UI had not changed. So: regenerate locally with `./scripts/generate-android-screenshots.sh` (references at `androidApp/src/screenshotTestDebug/reference/`; `SCREENSHOT_GALLERY.md`, `PREVIEW_COVERAGE.md` and `collections/` under `MobileGarage/screenshots/`). The dispatch-only `Android Screenshot References` workflow (`.github/workflows/android-screenshot-references.yml`, Linux, JDK 21 — the engine dies on the CI baseline JDK 17 with `UnsupportedClassVersionError`, run 36599489071) is the clean-room cross-check: `gh workflow run android-screenshot-references.yml`, `gh run download <run-id> -n android-screenshot-references -D MobileGarage/androidApp/src/screenshotTestDebug/reference`, then `SKIP_RENDER=1 ./scripts/generate-android-screenshots.sh` and `python3 scripts/generate-ui-gallery.py`. **Do not re-split the screenshot tests into their own module.**

**Layoutlib gotcha — custom 960-viewport vectors inside LazyColumn item headers.** `painterResource(R.drawable.outline_signal_disconnected_24)` (Material's 960×960 viewport SVG-export; the drawable itself was pruned in strategy 4.7) rendered via `Image` + `ColorFilter.tint` inside a LazyColumn item header silently dropped the entire item from the screenshot capture. Production rendered fine; only Layoutlib choked. Symptoms: the section just doesn't appear in the reference PNG, screenshot health-check still passes (file is non-empty), and "fixing" it by bumping `heightDp` does nothing. Workarounds, in preference order: (a) prefer Material `Icons.Outlined.*` / `Icons.Filled.*` (24-viewport vectors) for any drawable that lives inside a screenshot fixture; (b) use Material `Icon` Composable instead of `Image` + tint when you need to colorize. PR #623 hit this with the stale-pill icon; switching to `Icons.Outlined.SignalWifiOff` fixed it.

### Room Database Safety

When modifying Room entities or DAOs: (1) increment the `version` in `@Database` (`AppDatabase.kt`); (2) run `./gradlew :androidApp:assembleDebug` to regenerate the schema; (3) commit the new schema JSON alongside the code change; (4) **declare a `Migration` or `@AutoMigration(from = N, to = N+1)` to preserve data.** Full safeguard list (schema drift check in `validate.sh`, guardrails hook, `RoomSchemaTest` contract tests, exported schema files): see `MobileGarage/docs/ARCHITECTURE.md` § Database.

**Migration coverage is enforced** (PR #839, 2026-05-23). `RoomSchemaTest.everyVersionPairHasDeclaredMigration` parses `AppDatabase.kt` for declared `AutoMigration(from = X, to = Y)` entries and `DatabaseFactory.android.kt` for `MIGRATION_X_Y` constants, then asserts every consecutive schema-version pair has at least one declared migration. Skipping step (4) above fails this test with a clear message naming the missing pair. The check strips Kotlin comments before parsing so commented-out declarations don't count (that's the exact bug class — a developer commenting out the AutoMigration line "to test something" and not restoring it would otherwise pass). Schemas are also required to form a continuous chain — no gaps. **Companion runtime test:** `DatabaseSanityTest` (instrumented, in `:androidApp/src/androidTest/`) exercises a real Room DB end-to-end, but it uses `inMemoryDatabaseBuilder` and **never runs migration code itself**. The static check is the PR-time gate; an empirical `MigrationTestHelper`-based runtime test would need to live in commonTest or androidInstrumentedTest and was deferred because Room 2.7.2's KMP `MigrationTestHelper` constructor signatures are shadowed by the Android `Instrumentation`-coupled API when compiling for the Android target.

**Step 4 is load-bearing — do not skip.** The codebase uses `fallbackToDestructiveMigration(false)` (in `DatabaseFactory.android.kt`) which **drops every Room-managed table** on any version mismatch with no declared migration — not just the changed one. So a single-column index addition on `appEvent` would also wipe the user's `doorEvent` history. For data-preserving changes (adding columns with defaults, adding/removing indexes, adding tables), Room's auto-migration handles them with no spec class — declare `autoMigrations = [AutoMigration(from = 11, to = 12)]` in the `@Database` annotation, build, and inspect the generated `AppDatabase_AutoMigration_*_Impl.kt` to confirm it preserves your data. For non-trivial changes (column renames, type changes), write an explicit `Migration` class and register it on the database builder. This trap was hit in PR #660 — caught pre-release on review.

**Migration transitions are NOT empirically tested by the existing instrumented suite.** `DatabaseSanityTest` uses `inMemoryDatabaseBuilder`, which always starts at the latest version and so never runs migration code. To test a v(N)→v(N+1) transition with real data, use Room's `MigrationTestHelper` against an exported schema, or smoke-test the upgrade on the internal Play Store track (which is what we do today; the production-promotion gate is the actual test).

### AppComponent / kotlin-inject Safety

`@Singleton` is silent when misused. Two mechanical rules:

1. Every `@Singleton` provider must be reachable via an `abstract val x: T` entry point. Concrete `val x: T @Provides get() = ...` gives kotlin-inject nothing to override — `@Singleton` is ignored.
2. Every `@Provides fun` body takes its deps as parameters. Never call a sibling `provideX()` inside a body — that call is regular Kotlin and bypasses the `_scoped` cache.

When modifying `AppComponent.kt`: run `./gradlew -p MobileGarage checkSingletonCaching` (in `validate.sh`); inspect `androidApp/build/generated/ksp/debug/.../InjectAppComponent.kt` if it fails. New `@Singleton` state-owning providers need a matching `abstract val` + an `assertSame` identity test in `ComponentGraphTest`.

**Adding a provider can tip detekt `LargeClass` on `AppComponent`.** `AppComponent` carries `@Suppress("LargeClass")` (justified in its class KDoc — a DI graph is a flat `@Provides` list, not a complex god-class). If you removed it, adding the next provider would fail `:androidApp:detekt`. Keep the suppression; don't "fix" the size by splitting the component (that fights kotlin-inject's single-component model). Caught in PR #969 (a `BuildAppLogCsvUseCase` provider tipped it). Two related formatting traps hit in the same PR, both auto-fixed by `./gradlew -p MobileGarage spotlessApply` before push: a multi-line provider edit needs reformatting (the broader form of the iosFramework-spotless trap — run `spotlessApply` after any hand-written multi-line Kotlin edit), and an EOL `//` comment may not directly follow a KDoc (ktlint `no-consecutive-comments` — put the justification *inside* the KDoc and leave only the bare annotation).

Full validation procedure, the android/170 postmortem that motivated these rules, and the failure-mode catalog: see `MobileGarage/docs/DI_SINGLETON_REQUIREMENTS.md` and the kotlin-inject pattern guide at `MobileGarage/docs/guides/kotlin-inject.md`.

**Three DI components mirror each other by hand — and `validate.sh` fully checks only one.** A class in a shared KMP module (`viewmodel/`, `usecase/`, `data/`) can have a provider in **any of** `androidApp/.../di/AppComponent.kt` (Android, `@Singleton`), `iosFramework/.../NativeComponent.kt` (iOS, `@SharedSingleton`), **and** `wearApp/.../di/WearComponent.kt` (Wear, `@WearSingleton` — it wires shared repos like `FirebaseAuthRepository`, `NetworkDoorRepository`, `NetworkRemoteButtonRepository`). When you change such a class's constructor (add/remove a param), you MUST update **every component that wires it** in the same PR — grep all three for the matching `provide*`. The trap: `./scripts/validate.sh` compiles Android targets (which includes `wearApp`'s Kotlin) but **not** the iosFramework iOS targets, so a stale `NativeComponent` provider passes validate.sh *and* the Android required checks clean. Only the separate **iOS CI** (`Build iOS app + framework test`) catches it, and iOS CI is **not** a required status check — so a PR can auto-merge with a broken iOS `main`. Empirical: PR #871 (door-history load-more) updated only `AppComponent` → broke iOS on main (`No value passed for parameter 'fetchOlderDoorEventsUseCase'`) → hotfix #873.

### ViewModel fetch methods: set `Complete` explicitly on Success (ADR-023)

Every ViewModel method driving a `LoadingResult<T>` MUST set `LoadingResult.Complete(result.data)` in the `AppResult.Success` branch. `MutableStateFlow` dedups by equality; when a fetch returns the same value as cached, no observer fires and Loading latches forever (motivating bug: 2.4.4 Home-tab regression, PR #518).

Full rule, code example, and ADR-022 compatibility argument: see `MobileGarage/docs/DECISIONS.md` ADR-023.

### Adding per-user feature flags

The repo gates UI features per-user via a server-maintained email allowlist edited in the Firebase console. The canonical example is the **Function List** screen (PR #573). The full pattern — file checklist, naming conventions (`featureXAllowedEmails` config key, `XAccess` route, `featureX: Boolean` domain field), `Boolean?` tri-state semantics, what NOT to do — lives in [`docs/FEATURE_FLAGS.md`](docs/FEATURE_FLAGS.md). When adding a new flag, read that doc first; it answers "do I create a new endpoint or extend the existing one?" (per-feature today, bulk deferred to ~feature #3) and "what files do I touch?" (8 on the server, 6 on Android, 1 wire-contract fixture).

### Wire-contract fixtures (`wire-contracts/`)

Shared JSON fixtures pin the over-the-wire shape of HTTP endpoints between the Firebase server and the Android client. Each endpoint gets a directory under `wire-contracts/<endpointName>/` with one `response_<scenario>.json` per documented response. **Both** the server's Mocha tests AND the Android Ktor data-source tests load the same files, so a unilateral rename or shape change fails the test on at least one side. Production decoding stays `ignoreUnknownKeys = true` for forward-compat; tests deserialize the same fixtures in strict mode (`ignoreUnknownKeys = false`) so renamed/missing keys throw `SerializationException` instead of silently coercing to defaults. Setup + the rationale (vs. OpenAPI / protobuf) live in [`wire-contracts/README.md`](wire-contracts/README.md). When adding a new HTTP endpoint, drop a fixture file alongside its tests on day one.

### One ViewModel per screen (ADR-026)

Each `*Content.kt` screen Composable imports at most one ViewModel. New screens get a dedicated VM that aggregates whatever UseCases that screen needs — `FunctionListViewModel` is the canonical example. Sub-component Composables (e.g. `RemoteButtonContent`) import zero VMs and take state via parameters from their parent screen.

Enforced by `./gradlew -p MobileGarage checkScreenViewModelCardinality`, hooked into `validate.sh`. **`MobileGarage/screen-viewmodel-exemptions.txt` is empty as of `android/213` (2.15.3)** — every screen complies with the 1:1 rule. The check still fails when an exempt entry has been refactored to comply but stays in the file (so stale entries don't accumulate); keep the file empty unless a real, intentional, time-boxed exemption is added.

The legacy multi-purpose VMs (`AuthViewModel`, `DoorViewModel`, `RemoteButtonViewModel`, `AppSettingsViewModel`, `AppLoggerViewModel`) have all been deleted. The only remaining VMs are screen-scoped: `HomeViewModel`, `DoorHistoryViewModel`, `ProfileViewModel`, `FunctionListViewModel`, `DiagnosticsViewModel`. Each depends only on UseCases (Phase 43) + sanctioned ADR-015 managers (`CheckInStalenessManager`, `LiveClock`) + `DispatcherProvider` + primitives. **Non-screen orchestration code (`AppStartup`, FCM service, etc.) uses UseCases directly — never a ViewModel.** If you find yourself adding a VM dep to non-screen code, that's a signal to extract a UseCase instead.

**The complement (ADR-033, hard rule + enforced): UI-triggered work goes through the ViewModel — UI code must NOT reach a UseCase/Repository directly off the DI `component`.** Together these are total: UI-triggered → ViewModel; screen-less → UseCase-direct; nothing in between. A UseCase is exposed as a component entry point (`abstract val xUseCase`) ONLY for (a) a UI-less caller (FCM/`AppStartup`) or (b) `@Singleton`-DI machinery (kotlin-inject needs the `abstract val` to honor the scope — e.g. `computeButtonHealthDisplayUseCase`); anything else there is a smell. Platform side-effects that can't live in the shared KMP VM (clipboard write, file write, file-picker, share sheet) stay in the UI: the **VM owns the produce/decision** (fetch the token, build the CSV) and hands the value back; the **UI does only the irreducible platform write** — so the UI's *entry point* is a VM method, not a UseCase. Enforced by `checkUiLayerNoGraphAccess` (`buildSrc/.../architecture/UiLayerNoGraphAccessTask.kt`, in `validate.sh`): scans `androidApp/.../ui/` for the member-access pattern `component.<x>UseCase`/`component.<x>Repository` (member-access, NOT imports — a `:usecase` *data class* like `ButtonHealthDisplay` is legitimately imported by UI). `MobileGarage/ui-layer-graph-access-exemptions.txt` grandfathers known pre-rule violations during burn-down (fails on a stale entry; goal = empty). iOS (unlinted by buildSrc) follows the same rule by convention + review. **Burn-down in progress:** copy-auth-token + Export CSV are being routed through their VMs; until then their two files are exempted.

When adding a new screen: write the ViewModel first (in `usecase/.../<X>ViewModel.kt`), wire it into `AppComponent.kt` as a non-`@Singleton` `@Provides`, then resolve it from the screen via `viewModel { component.<x>ViewModel }`. Full rationale in `MobileGarage/docs/DECISIONS.md` ADR-026.

### Konsist — redundant architecture enforcement (additive to buildSrc)

[Konsist 0.17.3](https://github.com/LemonAppDev/konsist) is a `testImplementation` dep of `:androidApp` (added 2026-05-22 via PRs #836 + #837). The Konsist tests live under `MobileGarage/androidApp/src/test/java/com/chriscartland/garage/konsist/`.

**Adoption posture is EXPLICITLY ADDITIVE, not migration.** Every Konsist test mirrors a rule that is ALSO enforced by an existing `buildSrc/` Gradle task — both run on every PR. The duplication is intentional: two enforcement points, one structural (Konsist's typed PSI) and one textual (`buildSrc` grep), catch slightly different failure modes and surface the rule's existence in two CI logs.

Current Konsist tests:
- `ScreenViewModelCardinalityKonsistTest` — mirrors `checkScreenViewModelCardinality` Gradle task (ADR-026 / one VM per `*Content.kt`)
- `ImportBoundaryKonsistTest` — mirrors per-module `checkImportBoundary` tasks (6 KMP modules) + project-wide `org.mockito.*` ban
- `ComposableNullableDefaultKonsistTest` (PR #844, 2026-05-23) — blocks `T? = null` UI-data parameters on the SCREEN-LEVEL Composable in each `*Content.kt` (function name == file basename). Excludes `*ViewModel? = null` (route-entry test injection), `Boolean? = null` (tri-state feature flag), and function-type parameters. Motivation: PR #625 — `HomeContent.deviceCheckIn: DeviceCheckInDisplay? = null` let fixtures silently omit a production-rendered pill.
- `UiObjectStringLiteralKonsistTest` (strategy 4.6, 2026-09-29) — any `String`-typed function or property under `ui/` (preview files excluded by path) whose source carries a MULTI-WORD literal is a violation; user-visible copy belongs in `strings.xml`, resolved in the Composable (`RemoteOfflineText`, `DeviceCheckInWords`). It is the structural half of `checkNoLiteralStringsInCompose`, which only sees `Text("…")` inside Composables — the check-in pill's `label(age)` and its `NO_DATA_LABEL` sentinel sailed past that for months. Two words after dropping `$…` interpolations is the line, so test tags, keys and format punctuation are not flagged; `theRuleCanActuallyFire` runs the predicate over `konsist/offenders/LiteralWordsOffender.kt` in the TEST scope as its positive control. The pill itself now carries the typed `CheckInStatus` (`DeviceCheckInDisplay.status`) and hides its text on `NoData` rather than by comparing words; `DeviceCheckInWords.resource(age)` is the JVM-tested resource choice.

**`file.name` gotcha (Konsist 0.17.3).** `KoFile.name` returns the simple name **without** the `.kt` extension (`HomeContent`, not `HomeContent.kt`). The intuitive filter `it.name.endsWith("Content.kt")` matches **zero** files and the test passes vacuously. Use `it.path.endsWith("Content.kt")` instead. `ScreenViewModelCardinalityKonsistTest` had been silently vacuously-passing since PR #836 (2026-05-22) for exactly this reason; fixed in PR #844 alongside the new check. Both Konsist tests now use the corrected pattern AND the scope-sanity `require(filesInScope.isNotEmpty())` below.

**Drift policy (load-bearing — these rules are kept in sync by hand):**
1. When a module's `allowedPrefixes` list in `build.gradle.kts` changes, update the matching test method in `ImportBoundaryKonsistTest.kt`.
2. When `ImportBoundaryCheckTask`'s default `forbiddenPrefixes` changes, update `ImportBoundaryKonsistTest.defaultForbidden`.
3. When an exemption is added to `screen-viewmodel-exemptions.txt`, also add a Konsist `withoutNameContaining(...)` filter (or accept the test will go red and refactor instead).

A future "rules in sync" check could automate this, but isn't worth building until both enforcement points diverge in practice.

**Scope sanity pattern:** every per-module Konsist test contains a `require(filesInScope.isNotEmpty()) { "..." }` after the path-substring filter. Without it, a future Konsist scope misconfiguration (e.g., upstream library change to `scopeFromProduction()`) would silently make the test pass vacuously while drifting from the legacy Gradle task's coverage. The require triggers iff the filter returns 0 files; every audited module always has ≥1 production file. Apply this pattern to every new Konsist test that filters by path or package.

**Konsist tests don't re-trigger on bytecode-identical source edits (empirical, 2026-08-15).** Konsist reads SOURCES at runtime, but Gradle's up-to-date check for `:androidApp:testDebugUnitTest` tracks the compiled classpath. A source edit that produces identical bytecode — deleting an explicit type argument that inference reproduces, editing comments — does not rerun the Konsist tests locally, so a probe of a rule can silently report stale green (hit while teeth-checking `ViewModelDomainMirrorKonsistTest`: the stripped annotation "passed" until `--rerun-tasks` forced a real run, which failed correctly). **When verifying that a Konsist rule fires, always run with `--rerun-tasks`.** Real violations add declarations, which change bytecode and re-trigger normally; CI always runs fresh, so this is a local-probe hazard, not a CI gap.

**When to add Konsist instead of buildSrc:** for new rules that fit Konsist's vocabulary cleanly (file imports, class names, naming conventions, package boundaries), prefer adding to the existing Konsist test classes rather than writing a new `buildSrc/` task. For rules requiring parsed semantics that PSI exposes (annotation analysis, type-hierarchy walks, cross-file declaration references), Konsist is strictly easier. For rules requiring parsing of GENERATED code (KSP output, R8 mapping files, AGP intermediates), keep using `buildSrc/` — Konsist parses source, not artifacts.

**When NOT to use Konsist:** rules that depend on Gradle's project / dependency graph (e.g., the existing `architecture` task that walks `Project.configurations`) belong in `buildSrc/` — Konsist has no Gradle awareness.

### "Release all the apps" — decide per lane, don't release on autopilot

There are four independent lanes (`android/N`, `ios/N`, `wear/N`, `server/N`) and a request to release rarely means all four. A lane with no functional change is pure churn: it burns a version number, adds a Play/TestFlight build testers may install for nothing, and carries the nonzero risk any deploy does. Establish per lane whether there is anything to ship **before** bumping anything:

```bash
# 1. Did the lane's own code change since its last tag?
git diff --stat <lane-tag>..HEAD -- MobileGarage/wearApp/          # or androidApp/, iosApp/, FirebaseServer/

# 2. If not: does it consume a shared module that DID change?
grep -n "implementation(project" MobileGarage/wearApp/build.gradle.kts
git diff --name-only <lane-tag>..HEAD -- MobileGarage/usecase/ MobileGarage/domain/

# 3. If it does: does it actually reference the changed SYMBOLS?
git grep -l "ChangedType\|changedFunction" -- 'MobileGarage/wearApp/**'
```

Step 3 is the one that decides it. A shared module changing is not the same as a lane being affected — on 2026-07-31 `:domain` and `:usecase` had both changed, but `wearApp/` referenced none of the changed symbols, so a Wear release would have shipped a functionally identical app. Wear and Firebase were skipped; Android and iOS shipped. **When a lane's diff turns out to be empty or non-user-facing, ask rather than assume** (the maintainer's standing preference — see the test-only-versionName rule in `docs/RELEASE_STRATEGY.md`).

**Do not cut `android/N` and `wear/N` in the same minute.** The phone and the watch are ONE Play app (same `applicationId`), and the Play Developer API allows one open edit per app: when both release workflows uploaded concurrently (2026-10-03, `android/284` + `wear/33` tagged seconds apart), the phone's edit committed and the watch's died with `This edit has expired, please create a new Edit.` Nothing was uploaded for the watch; `gh run rerun <run-id> --failed` after the other lane's run finished succeeded on the first try. Push the second of the two tags only after the first lane's `Deploy to Google Play` step is green (iOS and the server are separate systems and can go in parallel with either).

Confirm what actually landed from the authoritative source, not the workflow's exit code: the `play-track-log` issue body for Play tracks (it names the versionCode/versionName per track), and App Store Connect / the run's own upload step for TestFlight.

### Releasing Android
Use `./scripts/release-android.sh` — never create or push tags directly (hooks block `git tag`). For the *why* behind the release model (layered rules, conformance audit, deviations), see [`docs/RELEASE_STRATEGY.md`](docs/RELEASE_STRATEGY.md).

**Tag-membership checks:** the hook also blocks `git tag --contains <sha>` (any `git tag` invocation except `git tag -l`). To ask "is commit X in tag Y?", use `git merge-base --is-ancestor <sha> <tag>` instead — same answer, hook-friendly.

```bash
./scripts/release-android.sh              # Interactive (terminal only)
./scripts/release-android.sh --check      # Print state + copy-paste-ready next command
./scripts/release-android.sh --confirm-tag android/N  # Normal release
./scripts/release-android.sh --dry-run    # Preview without releasing
```

**Always start with `--check`.** It prints the exact command to run next, with SHAs and tag numbers already filled in. Copy and paste that command — don't retype from memory. The `--check` output detects normal, rollback, and emergency states and prints the appropriate command for each.

The script computes the next tag as `android/<highest + 1>`. The `--confirm-tag` flag is a safety check — it must match the computed tag, it cannot override it. Deploys to Play Store internal track only — never production.

**Design principle — overrides confirm reality.** Every override flag takes a value (SHA or tag) that must match what's actually in the repo. Wrong value = refused. This makes correct usage easy (read from `--check`) and accidental usage hard (you'd have to type the right value for the wrong situation).

**Validation is required by default.** Run `./scripts/validate.sh` before releasing. If validation hasn't passed on the commit, the release script will block. For emergencies use `--confirm-unvalidated-release <sha>` — the SHA must equal the target commit. Always ask the user before skipping validation.

**Changelog entry is required by default.** `MobileGarage/CHANGELOG.md` must have a `## X.Y.Z` heading (matching `versionName` in `version.properties`) with a non-empty body before the tag can be pushed. The release script parses `versionName` and looks for the heading; missing or empty bodies block the release. Draft with `/update-android-changelog`. For emergencies use `--confirm-no-changelog <sha>` — the SHA must equal the target commit. Add the entry retroactively after a no-changelog release.

The changelog and the Play Store whatsnew are different files: `CHANGELOG.md` is the permanent internal history (every version, patches included); `distribution/whatsnew/` is rolling and only covers the current minor/major. Missing changelog entries silently went unnoticed through 2.5.0 (added in #548) — the gate closes that gap.

**Stat-cache stale after `validate.sh`** (was recurring — `android/193`, `android/194`, `android/248`, `server/24`). When the release script reported `Working tree has uncommitted changes` but `git status --short` was empty, it was git's stat-cache holding stale `lstat` info from files validate.sh touched (Gradle build outputs, marker file write): the quick dirty check uses timestamps; when they look new but content is identical, it falsely flagged dirty. **Both release scripts now run `git update-index -q --refresh` inside the clean-tree gate (before the `diff-index`/`diff` check), so this false positive should no longer occur** — the refresh re-stats every file and clears mtime-only false positives, and it can NEVER mask a real change (a file whose content differs from HEAD stays flagged). If you somehow still hit it (e.g. running an older script version), the manual fix is the same operation:
```bash
git update-index --refresh > /dev/null 2>&1   # forces git to re-stat everything
./scripts/release-android.sh --confirm-tag android/N    # then retry
```

**Rollback requires two steps** (intentionally hard to do accidentally):
```bash
git checkout android/M                 # 1. move HEAD to the commit you want to re-release
./scripts/release-android.sh --check   # 2. prints the rollback command with --confirm-hash and --confirm-rollback-from
```

**Versioning rule (see [CHANGELOG.md](MobileGarage/CHANGELOG.md#versioning)):** major = rewrite or core-experience shift; minor = added or removed user-facing feature/capability; patch = fixes, polish, refactors. `CHANGELOG.md` logs every version; `distribution/whatsnew/` gets one line per minor/major (patches roll up).

### Releasing from a git worktree (applies to android / ios / wear)

Background jobs routinely run in a worktree under `.claude/worktrees/`, and
`main` is normally checked out in the primary checkout. Git refuses to check
out the same branch twice, so **a worktree session can never be "on main"** —
which collides with the release scripts in several ways. Hit end-to-end
releasing `android/272` + `ios/9` (2026-07-26).

**1. The "must be on main" gate — `--confirm-hash` is the sanctioned override.**
All three release scripts gate on `[ -z "$CONFIRM_HASH" ] && [ "$CURRENT_BRANCH" != "main" ]`
(`release-android.sh:439`, `release-ios.sh:389`). The gate's own comment reads
*"Must be on main (when tagging HEAD) — override via `--confirm-hash`"*, so this
is the documented path, **not** a misuse of a rollback flag. Rollback is a
*separate* gate (`--confirm-rollback-from`) that only engages when the target is
behind the latest tag; releasing forward never trips it. Recipe:
```bash
# NOT release/* — that prefix collides with origin's long-lived `release`
# branch and the guardrails hook refuses to push it (see "Branch name
# collision with existing refs"). Any other prefix is fine.
git checkout -b changelog/<lane>-<N> origin/main
git rev-parse HEAD; git rev-parse origin/main     # MUST be identical — this is what makes the override honest
./scripts/validate.sh                              # marker is keyed to the commit
./scripts/release-android.sh --dry-run --confirm-tag android/N --confirm-hash <sha>
./scripts/release-android.sh          --confirm-tag android/N --confirm-hash <sha>
```

**2. `--check` does NOT know about this state — its printed command will fail.**
`--check` assumes you're on `main` and prints a bare
`--confirm-tag android/N`, which then dies at the branch gate. This is the one
**exception to the "copy-paste exactly what `--check` prints" rule**; you must
append `--confirm-hash <sha>` yourself. Everything else `--check` reports
(validation state, changelog, next tag) is still authoritative.

**3. The real safety net is server-side, so the override is not a blind spot.**
Both `release-android.yml` and `release-ios.yml` run a **`Verify tagged commit is
on main`** step before building. A tag cut from a commit that isn't an ancestor
of `main` fails there, not in TestFlight/Play. Always confirm that step is
`success` when reporting a release.

**4. `gh pr merge --delete-branch` errors in a worktree — but the merge SUCCEEDED.**
```
failed to run git: fatal: 'main' is already used by worktree at '/…/SmartGarageDoor'
```
gh performs the remote merge first, then tries to check out `main` locally to
delete the branch. Only that local cleanup fails. **Never re-run the merge** —
verify with `gh pr view <N> --json state,mergedAt` (expect `MERGED`). Remote
branch deletion still happens via the repo-level `delete_branch_on_merge: true`.

**5. `ExitWorktree` cannot rescue you here.** It only acts on worktrees created
by `EnterWorktree` *in the same session*. When the job *started* in a worktree
(the normal background-job case), it is an explicit no-op. Don't burn a turn on
it; use `--confirm-hash`.

### Play Store track-state log

`.github/workflows/play-track-snapshot.yml` records the current Play Store release-track state (internal / alpha / beta / production: versionCode → versionName, status, staged-rollout %) onto a single long-lived GitHub issue labelled `play-track-log`. The **latest** snapshot is written to the issue **body** (overwritten each run) and **also** appended as a **comment** (immutable, append-only history). It rolls over to a fresh issue past 1000 comments. Read-only against the store: `edits.insert` → `edits.tracks.list` → `edits.delete` (never commits). Reuses the `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` secret (the same SA that uploads — it has read access).

- **Triggers:** `workflow_dispatch` (run manually right after promoting a track in the Play Console) and `workflow_run` after *Android Release* succeeds (snapshots the new internal upload). Manual dispatch needs repo **Write** access (GitHub-enforced).
- **Why it matters:** release scripts only ever deploy to the **internal** track; promotions to alpha/beta/production are manual Console actions with no other record. This log is that record.
- **versionCode ↔ tag:** each `android/N` tag has `versionCode == N`, so the snapshot maps a code back to its `versionName` via `git show android/N:MobileGarage/version.properties` (needs `fetch-depth: 0`).
- **Gotcha (baked into the workflow):** read a just-created issue's number straight from `gh issue create`'s output URL — `gh issue list` is eventually consistent and won't surface it yet. Rendering is unit-tested (`.github/scripts/lib/format-snapshot.mjs` + `play-track-snapshot.test.mjs`). Shipped 2026-06-09 in PRs #860, #862 (first-run race fix), #863 (body+history+rollover+tests).

### Determining what's actually deployed / live (verify, don't recall)

**Before telling the user what is live in production, check authoritative sources — NOT memory and NOT a doc's status header.** Both drift fast; deploy/release state is exactly the kind of fact memories and "Status:" lines get wrong. Empirical (2026-06-28 session): an agent twice reported stale state to the user — "you should deploy `server/28`" when it had been **live since 2026-06-10**, and "the resolved-notification is parked" when its flag had been **on since 2026-06-22** — both from trusting a memory description + a stale doc header. The authoritative sources:

- **Server (Cloud Functions) — what `server/N` is live:** `gh run list --workflow=firebase-deploy.yml --limit 8` → the latest `success` run is the deployed tag. Deploys are **cumulative from the tagged commit**, so everything merged up to that tag is live (e.g. `server/30` deploying means `server/28`'s pagination is live too). Each `server/N` tag pushed via `release-firebase.sh` triggers a deploy, so a tag existing ≈ deployed — but confirm with the run list.
- **Android — what version is on which track:** the `play-track-log` issue (label `play-track-log`, currently #861) **body** holds the latest snapshot (internal / alpha / beta / production → versionName). Releases only ever reach the **internal** track; an empty `production` row means there is no public production release (the normal state for this repo).
- **A live config flag's value** (e.g. `resolvedOnCloseEnabled`) is in Firestore `configCurrent/current` — it is **not** knowable from the repo. There is now an authoritative read path for the editable boolean flags: **`scripts/set-config-flag.sh --list`** (needs a Firebase ID token in `GARAGE_ID_TOKEN`, from the app's "Copy auth token"; deployed `server/33`+). It returns each editable flag's current live value — use it instead of asking/recalling. Live snapshot 2026-07-03 (re-check with `--list`; values drift): `resolvedOnCloseEnabled=true`, `warningReplaceTagEnabled=true`, `resolvedNotificationPayloadEnabled=true`, `snoozeNotificationsEnabled=true`, `remoteButtonEnabled=true` — i.e. **all five on; the relaxed-A single-card notification is now ENABLED + LIVE in production** (the two single-card flags were flipped `true` 2026-07-03; no Android release needed — 2.20.2 already handles it; revert = flip either `false`, instant). Never infer a flag from a doc that says "off by default."

When a memory or doc header conflicts with these sources, the sources win — and fix the stale doc/memory in the same pass (that's what PR #947 did for the resolved-notification status).

### Play Store listing assets (icon, feature graphic, screenshots)

The release workflows only ship the AAB + `whatsnew/`, never images. **Screenshots** are uploaded by the dispatch-only **`Play Listing Images`** workflow (`gh workflow run play-listing-images.yml -f image_types=wearScreenshots -f apply=false` to rehearse, then `apply=true`); the **icon and feature graphic are still a manual Console step**. The procedure is the **`play-store-assets` skill** (`/play-store-assets`); read it before touching store assets. Shipped 2026-06-11 in PRs #882 (icon + feature graphic), #883 (generators + skill + staging), #884 (screenshots promoted to distribution); screenshot upload automated 2026-07-27 (#1138).

**`apply=false` is a real rehearsal, not a simulation.** Play edits are transactional, so a dry run performs the whole `deleteall` + upload into an edit and then abandons it — proving auth, the "Edit store listing" permission, image dimensions and count limits with zero public effect. Always dry-run first. Two guards live in `.github/scripts/lib/listing-images.mjs` (unit-tested, and the tests are part of the required `Script unit tests` check): an **empty set is refused** rather than treated as a no-op (syncing is `deleteall` + upload, so a typo'd path matching zero files would otherwise silently wipe that section of the live listing), and **only the curated tree is eligible** (the generated staging tree also has a `wear/` directory, so directory-name matching alone would publish un-curated candidate shots).

**Two-location model:**
- `MobileGarage/screenshots/store/` — **generated** staging (all candidates), committed, with an auto-generated `README.md` gallery. Regenerated by the generators; never hand-edited.
- `MobileGarage/distribution/playstore/` — **curated** set that mirrors what's live in the store (committed). Updated by hand: copy from staging → PR → manual upload. **No generator writes into `distribution/`.**

**Generators:**
- `MobileGarage/distribution/playstore/generate.sh` — icon-512 + feature graphic → staging (from `src/icon.svg`, a faithful port of `GarageDoorCanvas.kt`); also regenerates the **in-app launcher mipmaps** in `androidApp/.../res/` (app code, shipped in the AAB — distinct from the store-listing icon).
- `scripts/generate-store-screenshots.py` — phone + 7"/10" tablet screenshots → staging. **Wired into `scripts/generate-android-screenshots.sh`** (after the README framing step), so store screenshots regenerate with the normal `update-android-screenshots` flow; copying to `distribution/` is the only manual step. It **composes committed PNGs** (framed phone shots + CI-rendered tablet/3-pane reference renders) — no rendering, so it works despite local Layoutlib blank-render.

**Framing / aspect ratio (settled empirically — Play accepted these 2026-06-11):**
- **Phone**: the framed Pixel shots (`screenshots/framed/`, drawn by `scripts/frame-screenshot.py` — programmatic bezel, no asset) flattened onto **white**, native **~2.12:1**. Play **accepted** the native ratio — do NOT force 9:16 / add padding.
- **Tablet**: `frame_tablet()` wraps each landscape render in a programmatic tablet bezel centered on a **white 16:9 canvas** (7" → 3840×2160, 10" → 4494×2528). The white canvas both polishes the shot and makes it 16:9 in one step. Play states "16:9 / 9:16" and is stricter on tablets, so the native square-ish renders (1.28–1.6:1) DO need this; bare black bars looked bad (flatten transparent → black) — the fix was white background + a real frame, not bars.

### Releasing Firebase Server
Use `./scripts/release-firebase.sh` — same pattern as Android releases (same flags, same `--check` copy-paste workflow, same rollback recipe). Principles + conformance audit: [`docs/RELEASE_STRATEGY.md`](docs/RELEASE_STRATEGY.md).

```bash
./scripts/release-firebase.sh --check              # State + copy-paste-ready next command
./scripts/release-firebase.sh --confirm-tag server/N  # Normal release
./scripts/release-firebase.sh --dry-run            # Preview without releasing
```

**Always start with `--check`.** It prints the exact command to run next (normal, rollback, or emergency), with SHAs and tag numbers already filled in. Copy and paste — don't retype from memory.

**From a checkout that cannot push tags (a cloud session), add `--dispatch`.** The script runs the same gates, then starts `firebase-deploy.yml` by hand; the runner validates again, runs this same script to cut the tag, and deploys. It releases `main`'s head only: rollbacks and emergency overrides still need a checkout that can push tags. Start it through the script, and confirm the run succeeded before reporting a release, because the tag does not exist until the runner's gates pass.

The script computes the next tag as `server/<highest + 1>`. The tag's workflow deploys the Firestore security rules, then the Cloud Functions, then verifies both against production (indexes and hosting are not deployed).

**Validation is required by default.** Run `./scripts/validate-firebase.sh` before releasing (runs `npm run build` + `npm run tests`, writes marker with commit SHA). For emergencies use `--confirm-unvalidated-release <sha>` — the SHA must equal the target commit. Remote Firebase CI status is also checked but is warn-only (not all commits run full CI).

**Changelog entry is required by default.** `FirebaseServer/CHANGELOG.md` must have a `## server/N` heading with a non-empty body before the tag can be pushed. See the file's header for the supersede rule (bug-chase chains may replace the predecessor's entry instead of appending). Draft with `/update-firebase-changelog`. For emergencies use `--confirm-no-changelog <sha>` — the SHA must equal the target commit. Add the entry retroactively after a no-changelog release.

**Rollback = two steps** (same as Android):
```bash
git checkout server/M
./scripts/release-firebase.sh --check   # prints --confirm-hash + --confirm-rollback-from command
```

**Firebase server operations:** See [`docs/FIREBASE_DEPLOY_SETUP.md`](docs/FIREBASE_DEPLOY_SETUP.md) — long-term maintenance guide. Covers: release process, rollback, monitoring & logs, cost hygiene, Node/runtime deprecation calendar, deployer-SA re-provisioning + rotation, required GitHub secrets, required GCP APIs, and a troubleshooting table. CI deploy was fixed 2026-04-21 after a long period of silent-failure (`firebase deploy` exiting 0 despite `⚠ failed to update function` — the doc describes how to recognize it and what role was missing).

**Database refactor plan:** See [`docs/FIREBASE_DATABASE_REFACTOR.md`](docs/FIREBASE_DATABASE_REFACTOR.md) — phased plan to centralize 18 `new TimeSeriesDatabase(...)` calls into typed per-collection singletons with in-memory fakes. Includes goals, backward-compatibility principles, long-term maintenance rules, and safety guards (contract tests, scope rules). Zero production data impact when followed; rollback via `git revert` at any phase boundary.

**Config authority rule** (active): production server config is the single source of truth for device build timestamps. The four pubsub/HTTP handlers read `body.buildTimestamp` / `body.remoteButtonBuildTimestamp` from config and throw on null (ERROR-level log) — no hardcoded fallbacks. If you see `buildTimestamp missing from config` in Cloud Logs, restore production config via `httpServerConfigUpdate` before considering a code revert. Full rule + operator runbook: [`docs/FIREBASE_CONFIG_AUTHORITY.md`](docs/FIREBASE_CONFIG_AUTHORITY.md). Historical rollout: [`docs/archive/FIREBASE_HARDENING_PLAN.md`](docs/archive/FIREBASE_HARDENING_PLAN.md) (Parts A and B, shipped through `server/17`).

**Flipping a boolean feature flag — use the SAFE tool, not raw Firestore (`server/33`+).** `scripts/set-config-flag.sh <flag> <true|false>` (and `--list` to read) hits the `configFlags` endpoint, which **structurally cannot clobber** `buildTimestamp`/secrets/allowlists: it writes only one key from a hardcoded allowlist (`resolvedOnCloseEnabled`, `warningReplaceTagEnabled`, `resolvedNotificationPayloadEnabled`, `snoozeNotificationsEnabled`, `remoteButtonEnabled`), as a read-modify-write that preserves every other field, and refuses to write if `buildTimestamp` is absent. **Auth = a Firebase ID token** (`GARAGE_ID_TOKEN`, from the app's "Copy auth token", Android or iOS) whose verified email is in `body.configFlagAdminAllowedEmails` (console-edited, deny-all when unset — the one thing the tool can't set, by design). This is the preferred way to toggle any of those flags; `httpServerConfigUpdate` (whole-doc overwrite) stays reserved for the non-flag fields (allowlists, timestamps, secrets) via the console or a full-body POST. Design + the ID-token-vs-shared-key rationale: [`docs/FIREBASE_CONFIG_AUTHORITY.md`](docs/FIREBASE_CONFIG_AUTHORITY.md) § "Toggling a boolean feature flag"; endpoint at `FirebaseServer/src/functions/http/SetConfigFlag.ts`.

**`doorCommand` endpoint — FOR VOICE, verdict-only, and structurally unable to press the button.** `httpDoorCommand` (`FirebaseServer/src/functions/http/DoorCommand.ts`) takes `{"command":"open"|"close"}` and answers whether that command is actionable against the door's real state, moving a rule that currently lives on each client onto the server (CLAUDE.md § Server-Centric Design). It runs **in parallel to `addRemoteButtonCommand`** and does not replace it. **Voice is the intended and only caller: a spoken sentence names a direction, which is the thing this gate judges. Screen taps do not and must NOT be routed here** — the remote button is a toggle (one press, no direction), so the phone's tap-to-confirm and the watch's press-and-hold mean "act on the door" and keep using `addRemoteButtonCommand` unchanged. Pointing these verdicts at a tap would refuse valid presses: with the door open a tap is fine (it closes), while `OPEN` as a *command* is correctly refused as already-open. Tapping remains the primary way to work the door. **It never touches the door**: the device opens the garage by polling `RemoteButtonCommandDatabase`, and this module never imports that database, so `executed` is the literal `false` with no branch that sets it otherwise. `HttpDoorCommandTest`'s *"has no route to the door"* asserts the import is still absent (verified to fail by temporarily re-adding the import — do not delete it when arming execution, re-point it). Auth is **already the real auth**, mirrored from the push-button handler in the same order (config-enabled → push-key → id-token → allowlist), deliberately so that the change which arms this endpoint touches only the acting code and not the authentication. The decision table is pure and separate (`controller/DoorCommandGate.ts`) and is pinned by the **shared** fixture `wire-contracts/doorCommand/verdict_table.json` — the Kotlin gate (`VoiceDoorStateMapper` + `VoiceCommandController.gateReason`) implements the same rule, and pointing its tests at the same file is the intended next step. The server additionally judges **check-in staleness** (11 min, mirroring `CheckInStatusMapper.STALE_THRESHOLD_SECONDS`), which is the gap the watch cannot close for itself. A refused command is a **200**, not a 4xx — 4xx is reserved for "you may not ask". Live since `server/35`; **fixed in `server/36`**, which is where it started actually working (see next bullet).

**Reading the current door state: use `SensorEventDatabase.DATABASE.getCurrentEvent()`, never `getCurrent()`.** The stored document is a *wrapper*, not a reading — `eventsCurrent/<buildTimestamp>` is `{ buildTimestamp, previousEvent, currentEvent: { type, checkInTimestampSeconds, … } }` — and `getCurrent()` hands the whole wrapper back as `any`, so `doc.type` compiles, returns `undefined`, and is indistinguishable from a door that has never reported. `model/SensorEventDocument.ts` owns the `currentEvent` key and the `readCurrentEvent(doc)` unwrap; `getCurrentEvent()` is the sanctioned read. Empirical: `httpDoorCommand` read the wrong level and refused **every** spoken command with `DOOR_STATE_UNKNOWN` for the whole of `server/35` (fixed in `server/36`).

**`getCurrentEvent` is deliberately NOT a member of the `SensorEventDatabase` interface** — it is derived from `getCurrent`, so a fake installed via `setImpl` supplies raw storage only and **cannot** implement the unwrap differently from production. That is the general shape worth copying: **when a fake can answer a document shape production never stores, a wrong fixture and a wrong reader can agree with each other and the suite goes green while the feature is dead.** Put the interpretation somewhere the fake cannot override, and it fails in tests exactly as it fails in production. The door-command fixtures had been seeded *bare* (matching the wrong reader) while `OldDataFCMFakeTest` seeded the same fake correctly all along — the fake was never the problem, the hand-written fixture was. Companion rule: **pin producer↔consumer with a round trip** (`test/model/SensorEventDocumentTest.ts` asserts what `EventUpdates` actually writes is what `getCurrentEvent` reads, stating the shape nowhere by hand). This is the storage-side analogue of `wire-contracts/`, which only pins HTTP shapes.

**The voice clients call it as a THIRD gate (Android 2.23.9 / Wear 0.7.1).** Order in `VoiceCommandController.commit()`: local gate → local re-check → **server verdict** → press. It is strictly additive — `VoiceCommandEnvironment.confirmWithServer` returns a refusal-or-null and has no return value that turns a locally-refused command into a permitted one, so consulting the server can only ever refuse, never permit. The press still goes through `addRemoteButtonCommand` unchanged; the endpoint is not on the acting path. **An unreachable server REFUSES** (`SERVER_UNREACHABLE`), which costs little because the press targets the same backend a moment later. A locally-refused command short-circuits and never makes the round trip. Two deliberate calls: a **signed-out** user PROCEEDS past this gate (being signed out is not a fact about the door; the press path's own auth gate refuses without a network call and words it as a failed send — pinned by `HomeViewModelTest.voiceCommandCommitWhileSignedOutFailsWithoutPressing`), and the check runs while still `Armed` so it stays cancellable rather than inventing a fourth visible state. **The watch is the real winner**: the server judges check-in staleness, which the watch has never been able to judge for itself — so a watch with a stale check-in now refuses commands that previously went through. The simulated voice surface implements `confirmWithServer` **locally and never touches the network**, preserving its no-route-to-the-garage property. Server rejection values map 1:1 onto `VoiceCommandIgnoreReason`, so refusals reuse existing wording; only `SERVER_UNREACHABLE` needed new copy.

**Handler pattern** (active): every HTTP/pubsub handler in `FirebaseServer/src/functions/` follows a pure `handle<Action>(input)` core + thin wrapper split. New handlers should follow the same pattern from the start. Full pattern + service-bridge convention + preserved-quirk callouts: [`docs/FIREBASE_HANDLER_PATTERN.md`](docs/FIREBASE_HANDLER_PATTERN.md). Historical rollout: [`docs/archive/FIREBASE_HANDLER_TESTING_PLAN.md`](docs/archive/FIREBASE_HANDLER_TESTING_PLAN.md) (H1–H6 across PRs #504–#516, shipped through `server/18`).

**Event-history pagination** (active, `server/28`+; page size raised 50→100 in `server/29`): `eventHistory` returns a windowed default (last 7 days, max 100, newest first) plus cursor pagination via an opaque `nextPageToken`; null token = end-of-history. The window is **universal** — when this deploys, an un-updated app's history view narrows to ~1 week. Wire-compatible (all legacy keys kept; client sends both `pageSize` and legacy `eventHistoryMaxCount`). Token format, the request decision tree, and the Option-B index reuse are in [`docs/EVENT_HISTORY_PAGINATION.md`](docs/EVENT_HISTORY_PAGINATION.md); the Android consumer side is ADR-028. **Deploy gotcha:** the core feature reuses the existing index, but the backward (`newer`) direction needs a new **ASC** `eventsAll` index. That index was **deployed 2026-06-10 and the newer direction is verified working in production** (still client-dormant — the UI only scrolls older). Note for *future* `firestore.indexes.json` changes: the index is **not** deployed by the functions release — run `firebase deploy --only firestore:indexes` separately, and Firestore builds composite indexes asynchronously (queries needing a still-`CREATING` index 500 until `READY`).

**Dormant config readers need encoding audits.** The `remoteButtonBuildTimestamp` config value has been stored **URL-encoded** since April 2021, but its reader was commented out for ~5 years. PR #492 (A1 v1) uncommented it without handling the encoding and would have passed URL-encoded strings to Firestore queries if deployed; caught pre-release and reverted in PR #494. **Before enabling any long-dormant config reader, verify the stored value shape matches what downstream code expects.** `decodeURIComponent()` is idempotent for plain ASCII, so defensive decoding is a safe pattern when shape is ambiguous.

### Secret Management (Android)
The app requires secrets in `local.properties` (decrypted from GPG at build time):
- `SERVER_CONFIG_KEY`, `GOOGLE_WEB_CLIENT_ID` — required for all builds
- `GARAGE_RELEASE_KEYSTORE_PWD`, `GARAGE_RELEASE_KEY_PWD` — release builds only
- Scripts: `release/decrypt-secrets.sh`, `release/clean-secrets.sh`

### PR Workflow
- **After modifying files, ask the user what to do with them.** Never end a session with a dirty tree without surfacing the question. Don't open a PR, commit, or revert autonomously — ask first. The user usually wants fast PR creation, but wants to confirm scope and timing each time files change.
- **Auto-merge — first-PR ask.** On the first PR of a session, ask whether to enable auto-merge. Offer three answers: one-time (this PR only), session default (apply to every later PR you open in this session), or no. Once a session default is given, don't re-ask about auto-merge — but still ask before opening each subsequent PR.
- Always create feature branches — never push to main
- Always `--squash --delete-branch` when merging PRs
- Never use `--admin` to bypass CI — enforce_admins is enabled
- Keep PRs small and focused (one concern per PR)
- Create multiple non-conflicting PRs in parallel — don't wait for CI on each one
- `cd` and `git -C` are blocked by hooks — run all commands from the repository root

**Branch deletion is repo-level, not flag-level.** `gh pr merge --squash --delete-branch` only deletes the head branch when gh performs the merge **synchronously**. When you enable auto-merge with `gh pr merge --auto --squash --delete-branch <N>`, GitHub performs the actual merge later — and `--delete-branch` is **silently ignored** in that path. Result: stale branches accumulate post-merge. The fix is the repo-level `delete_branch_on_merge: true` setting (toggled on 2026-04-25 after a one-time cleanup of ~470 stale branches). With it enabled, every merged PR — sync or auto-merge — has its head branch auto-deleted. To verify or re-enable: `gh api repos/cartland/SmartGarageDoor --jq '.delete_branch_on_merge'` (must return `true`).

**Deleting a remote branch when checked out on main:** the `git-guardrails.sh` hook blocks `git push origin :<branch>` because any push from `main` is rejected — even a delete refspec. Workaround: use the GitHub API directly, which sidesteps the local hook: `gh api repos/cartland/SmartGarageDoor/git/refs/heads/<branch> -X DELETE`. Same effect, doesn't require switching off main first. Useful for cleanup of orphan branches that don't correspond to a merged PR (those are NOT auto-deleted by the repo setting).

### Keeping PRs Mergeable
Branch protection requires PRs to be up-to-date with main before merging. This means PRs merge one at a time and each merge can make others stale.

**After every PR merge:**
```bash
# Check all open PRs for conflicts or behind status
gh pr list --state open --json number,mergeStateStatus --jq '.[]'
# Update each one
gh pr update-branch <number>
```

**Before creating a new PR:**
- Check which files open PRs touch: `gh pr diff <number> --name-only`
- Don't create a PR that modifies the same files as an open PR — it will cause merge conflicts
- If you must touch the same file, wait for the open PR to merge first

**If a PR has conflicts (mergeStateStatus: DIRTY):**
1. Checkout the branch locally
2. Rebase on origin/main: `git rebase origin/main`
3. Resolve conflicts
4. Force push: `git push --force-with-lease`

**Stacked PRs (dependent branches):**
When PRs must merge in order (e.g., PR B depends on PR A's code):

1. **Always use `--base main`** — GitHub CI only runs on PRs targeting protected branches. Using `--base feature-branch` means CI never triggers, and changing the base later does NOT re-trigger workflows.

2. **Document merge order in each PR body** — every PR in a stack must state its position and dependencies so reviewers (and auto-merge) don't merge out of order:
   ```
   ## Merge order
   This is PR 2 of 3 in the auth refactor stack.
   ⚠️ Merge AFTER #326. Do not merge before #326 lands on main.
   Full stack: #326 → #327 → #328
   ```

3. **Enable auto-merge on all PRs** — they serialize naturally. After PR A merges, PR B becomes stale (behind main), GitHub auto-updates it, CI re-runs, then auto-merge fires. Each waits for the previous CI cycle (~5-10 min per PR).

4. **PR diff shows parent commits temporarily** — after the parent squash-merges, GitHub auto-updates the stacked PR to show only its own changes. **GitHub's auto-update is not always reliable**, especially across long stacks (3+ PRs) where each squash-merge produces a different SHA from the original commit. Symptoms: child PRs flip to `mergeStateStatus: DIRTY` / `mergeable: CONFLICTING` after a parent squash-merges, even when the file changes don't actually conflict. The fix is a manual rebase per child PR — git's patch-id matching detects the squashed-version-of-old-commit and skips it via "warnings: skipped previously applied commit":
   ```bash
   # Disable auto-merge on the stuck child PR (mandatory — push is hook-blocked otherwise)
   gh api graphql -f query='mutation($id: ID!) { disablePullRequestAutoMerge(input: {pullRequestId: $id}) { pullRequest { number } } }' \
     -F id=$(gh pr view <N> --json id --jq .id)
   git fetch origin main
   git checkout <child-branch>
   git rebase origin/main          # auto-skips already-applied commits
   git push --force-with-lease origin <child-branch>
   gh pr merge --auto --squash --delete-branch <N>
   ```
   Hit this on every child PR in the spacing rollout (#680→#683 stack, 2026-05-08). Stage 4's branch had 4 pre-rebase commits (Stages 3a/3b/0/4); after the rebase only Stage 4's commit remained on top of main.

5. **Run `spotlessApply` (and any other formatter / linter auto-fix) on BOTH branches before pushing.** When iterating on the child PR — e.g., during a compile-fix cycle — formatting fixes naturally land only on the child's branch. If the child squash-merges first, its diff carries the corrected formatting into main, but the parent PR is left with stale, pre-fix code that fails CI's spotlessCheck. The parent's `mergeStateStatus` flips to `DIRTY` and it's dead-ended. Recovery is to close the parent as obsolete (its content already shipped via the child), but the cleaner pattern is to run `./gradlew :androidApp:spotlessApply` on the parent branch before opening the stack — same for any other check that auto-fixes (`./scripts/firebase-npm.sh run lint --fix` if the stack touches Firebase). PR #588 hit this on 2026-04-28; #589 (the child) merged with the spotless-fixed code, leaving #588 orphaned.

**Watch for PR starvation:** When many PRs queue up, the last one keeps getting pushed back as others merge ahead of it. Each merge makes it stale, requiring another CI run. If a PR has been open for a long time, prioritize merging it before creating new ones.

**Auto-merge rule:** Before modifying a PR in any way (pushing commits, amending, force-pushing), you MUST first check if auto-merge is enabled and disable it:
```bash
# Check if auto-merge is enabled
gh pr view <number> --json autoMergeRequest --jq '.autoMergeRequest'
# Disable auto-merge before modifying — NOTE: the guardrail hook blocks
# `gh pr merge --disable-auto` because any `gh pr merge` invocation must
# include --squash --delete-branch. Use GraphQL directly:
gh api graphql -f query='mutation($id: ID!) { disablePullRequestAutoMerge(input: {pullRequestId: $id}) { pullRequest { number } } }' \
  -F id=$(gh pr view <number> --json id --jq .id)
# After pushing, re-enable
gh pr merge --auto --squash --delete-branch <number>
```
A guardrail hook blocks `git push` when auto-merge is active on the target PR. If the push is blocked, disable auto-merge first (via GraphQL per above), push, then re-enable. Never push to a PR with auto-merge enabled — the merge may execute before the push arrives, silently losing commits.

**Auto-merge already fired — local branch is orphaned.** When the GraphQL `disablePullRequestAutoMerge` mutation returns `"Can't disable auto-merge for this pull request"` while `gh pr view N --json autoMergeRequest` still shows it set, the most likely explanation is the PR has **already merged** and the cached `autoMergeRequest` field is stale. Confirm with `gh pr view <N> --json state,mergedAt,headRefName`. If `state == "MERGED"`, the head branch was deleted on the remote (assuming `delete_branch_on_merge: true`) and your local branch is dead. Pushing it again creates a stale duplicate remote branch with no PR. Recovery: stash → `git checkout main && git pull` → new branch from main → pop stash → open a fresh PR. Delete any stale duplicate remote branch you accidentally created via `gh api repos/cartland/SmartGarageDoor/git/refs/heads/<branch> -X DELETE`. **Lesson:** before adding follow-up commits to a PR you opened earlier in the same session, check `state` — auto-merge may have fired during your validation cycle.

**Branch naming:** The `git-guardrails.sh` hook matches the pattern `\b(main|master)\b` on `git push` command lines to block pushes to the default branch. This also triggers false-positives on branch names containing `main` as a substring (e.g., `refactor-main-kt`). Avoid those substrings in branch names, or rename before pushing.

**Compound-command trap:** the same `\bmain\b` regex is greedy across the entire command line, so chaining `git push -u origin <feature-branch> && gh pr create --base main ...` is blocked even when the push itself is fine — the hook sees `git push` + `\bmain\b` (in `--base main`) together. Workaround: run them as **two separate Bash calls** (push first, then `gh pr create`). Same trap fires for any chained command after `git push` that includes `main` literally (e.g. `git push && open https://github.com/.../tree/main`).

**Compound-command trap variant 2 — current-branch check fires before checkout runs:** `git checkout -b feature/X origin/main && ... && git push -u origin feature/X` is blocked with `BLOCKED: You are on 'main'. Switch to a feature branch before pushing.`, even though the checkout earlier in the chain would put you on `feature/X` before push runs. The hook is a `PreToolUse` that evaluates `git rev-parse --abbrev-ref HEAD` at hook-eval time, before bash runs anything. The earlier `git checkout` in the same compound call doesn't help. Workaround: split into **two Bash calls** — `git checkout -b feature/X origin/main && git add ... && git commit ...` first, then `git push -u origin feature/X` separately.

**Compound-command trap variant 3 — a blocked call runs NOTHING, so the mutation you chained before the push silently did not happen.** This is the dangerous one, because the failure is invisible: the hook is `PreToolUse`, so when it rejects `git add … && git commit … && git push …`, the **`add` and `commit` never execute either**. The tree is left dirty (or the commit un-amended) while the transcript shows only the push being refused, which reads like "push blocked, everything else fine."

Two ways this bites, both hit for real:

- **Silent partial merge.** `git add X && git commit --amend && git push` was blocked (auto-merge was on). After disabling auto-merge, a bare `git push --force-with-lease` succeeded — pushing the **un-amended** commit. PR #1166 merged missing 25 String Catalog keys and a type unification, and the follow-up report gave a wrong key count. Fixed forward in #1168.
- **`gh pr create` says "No commits between main and …".** The branch was pushed but the commit never happened, because `add && commit && push` had been rejected for an unrelated reason (a `release/*` branch name, below). The empty-PR error is the *first* visible symptom.

**Rule: never chain a repository mutation with `git push` in one Bash call.** Stage and commit in one call, push in the next. After any blocked call, run `git status` before assuming what state you are in — and after any `--force-with-lease` push that followed a block, confirm the pushed commit actually contains what you intended (`git show --stat HEAD`).

**Branch name collision with existing refs:** a long-lived `release` branch exists on `origin`. Pushing a new branch with a path like `release/server-14-changelog` fails with `! [remote rejected] ... (directory file conflict)` because git refuses to create a ref nested under an existing branch name. Use `changelog/*`, `docs/*`, `hardening/*`, or similar prefix instead of `release/*` for ordinary work.

**Auto-merge stuck on stale base:** if a PR has auto-merge enabled, all CI checks green, and `mergeStateStatus: CLEAN`, but it still hasn't merged, the likely cause is a stale base commit. GitHub doesn't always auto-update PRs when `main` moves forward. Fix: `gh pr update-branch <number>` — pulls main into the PR branch, CI re-runs, auto-merge then fires. Check for this if a PR sits open much longer than the normal CI cycle (~5–10 minutes).

### Dev Mode
Toggle: `touch .claude/.dev-mode` (enable) / `rm .claude/.dev-mode` (disable).

When active, a Stop hook blocks Claude from ending its turn and directs it to:
1. Check open PRs — merge any that passed CI (`--squash --delete-branch`)
2. Read `docs/TESTING.md` and `docs/MIGRATION.md` for next action items
3. Pick the highest-priority undone item
4. Create PRs on separate branches that don't conflict with each other
5. Don't wait for CI — start the next PR while CI runs on the previous one
6. Run `./scripts/validate.sh` before pushing code changes
7. Keep PRs small and focused (one concern per PR)

**Interaction with backlog hook:** The `check-pr-backlog.sh` hook warns at 5+ open PRs and blocks at 10+. Dev mode yields (stops blocking) when 10+ PRs are open AND none are mergeable — this prevents an infinite loop where dev mode says "keep working" but backlog says "merge first" with nothing to merge.

**Stopping dev mode:** Run `rm .claude/.dev-mode` yourself when ANY of these apply:
1. **User says stop** — "stop", "pause", "that's enough", or confirms via `AskUserQuestion`.
2. **Work is done** — all planned PRs are created/merged and no more meaningful parallel-PR-friendly work remains. Don't keep the loop running just to search for marginal tasks.
3. **Blocked** — all open PRs are waiting on CI with nothing else to do.

Do not just tell the user to run it — the next Stop hook fires before they can act, leaving the loop active. If intent is ambiguous, ask via `AskUserQuestion` first. The user can still `rm` it themselves or press Ctrl+C.

### Claude Hooks (.claude/hooks/)
- **block-admin-bypass.sh** — Denies `--admin` on PR merges
- **git-guardrails.sh** — Blocks push to main, force push, destructive commands; enforces squash merge; warns on stale validation; blocks push to branches with auto-merge enabled; blocks pushing a release tag by any route (`git tag`, `--tags`, `refs/tags/`, `push <remote> tag <name>`, or a bare `push origin android/N`/`ios/N`/`server/N`) — release tags may only reach origin via the release scripts
- **check-pr-backlog.sh** — Warns at 5+ open PRs, blocks at 10+
- **dev-mode.sh** — Keeps Claude working when `.claude/.dev-mode` exists
- **warn-shell-loops.sh** — Warns on `for`/`while` loops (prefer separate Bash calls)
- **warn-command-substitution.sh** — Warns on `$(...)` command substitution (harder to review)
- **block-large-image-read.sh** — Blocks Read on images whose long edge exceeds 2000px (many-image conversations reject these with InputValidationError). Only Read; Write/Edit/Bash unaffected so scripts can still generate and commit oversized PNGs (e.g. 1294×2744 framed screenshots). Resize and Read the smaller copy: `sips -Z 2000 path/to/image.png --out /tmp/preview.png`. Added in PR #649.

### Testing Philosophy
- Tests must add value — no coverage for coverage's sake
- Prefer fakes over Mockito mocks (aligns with KMP migration target)
- CI is the deployment gate — if CI passes, the app is safe to ship
- **A test whose assertions are all "these two things are equal" needs a positive control.** Parity/consistency suites fail open: if the function under test degenerated to returning one value for everything, every equality would pass and the suite would go green while the app was broken. Pair them with one assertion that two things must **differ**. Canonical: `WearConfirmParityTest` asserts every voice haptic matches its hold counterpart, *and* that Committed and Refused do NOT feel the same — otherwise a `constantFor` returning a single constant would satisfy the whole file. Same shape for grep- and reflection-based checks (`AppBuildFactTest.theVocabularyCheckCanActuallyFail` proves its own substring list can fire). This is the assertion-level version of the vacuous-pass family already documented for Konsist `file.name` and POSIX-ERE `\b`: **before trusting a green check, ask what it would do if the thing it inspects returned nothing at all.**
- Reference: [battery-butler](https://github.com/cartland/battery-butler) for testing patterns AND build/check infrastructure (it has a richer `buildSrc/` plugin set — `PreviewCoverageCheckTask` was ported from there in #629; `PreviewTimeCheckTask`, more sophisticated `ImportBoundaryCheckTask`, etc. are unported reference patterns)
- **Don't unit-test transient `MutableStateFlow` values when the underlying work doesn't actually suspend.** With non-suspending fakes, the `flag.value = true` → suspend call → `flag.value = false` sequence completes synchronously inside `runCurrent()`, and `MutableStateFlow`'s equality-based conflation means observers may only ever see the final `false`. Two options: (a) make the fake actually suspend at the right boundary (e.g. add `yield()` or use a `CompletableDeferred`), or (b) test only the safety property — the flag returns to false after the action — and rely on the screenshot test for the visual + manual smoke for the UX. Option (b) is the default. Hit this in PR #675 attempting to test `clearInFlight`
- **Device-only behavior needs a pre-release verification design.** Several categories of behavior in this app are only observable on a physical device + a real Play Store install: `WindowInsets.safeDrawing` and gesture-nav coexistence (Compose previews / Layoutlib screenshots render with zero system insets), real FCM delivery, ESP32 sensor + button-token round-trip, real Google Sign-In token semantics, R8/Proguard release builds (debug builds skip them), Doze / JobScheduler timing, and display-cutout interaction. **When a PR touches any of these, the design must include a way to verify it BEFORE shipping** — treat the verification gap as a design defect, not a workflow inconvenience. Practical rules: (1) for `WindowInsets` / gesture nav / cutouts / IME — write a screenshot fixture that injects a fake non-zero inset (via `CompositionLocalProvider` + a Box that simulates the inset); the fixture diff in the PR proves the math. (2) For FCM payloads / topic names — extend `FcmPayloadParserTest` or a `wire-contracts/` JSON fixture; don't rely on the device for parser correctness. (3) For release-only behavior (R8, signing) — opt into `VALIDATE_R8=1 ./scripts/validate.sh`. (4) When *none* of the above is feasible, note the gap once in the PR body ("verification gap — only observable on a real device") and stop there. **Do not add the smoke item to `MobileGarage/docs/PENDING_SMOKE_TESTS.md` unprompted, and do not list "smoke this on a device" as a follow-up step in release reports or status summaries.** That file is user-maintained; the user runs smoke when they choose to and almost always refuses manual verification before a release (stated 2026-05-29). The 2.16.12 edge-to-edge fix (`android/226`) is the canonical "I only saw it after release" example: Compose previews render with zero insets, so the harsh-cutoff bug above the gesture nav was invisible until it hit a real device. Going forward, screenshot fixtures with simulated insets are warranted for any inset-sensitive change. Self-check before opening a UI PR: *if CI can only verify the code compiles and the screenshot renders with default zero-insets, what does production add that I'm not testing?*
- **CLI testing is the release gate, period.** `validate.sh` + unit tests + instrumented tests (on a connected device or emulator, run via `./scripts/run-instrumented-tests.sh`) + screenshot tests + wire-contract fixtures must be sufficient. The canonical release "done" state ends at *deployed to Play Store internal track* (Android) or *Cloud Functions deploy complete with `✔ Deploy complete!` marker* (Firebase) — there is no "now go smoke X on a device" addendum. If a behavior cannot be verified by CLI testing, that is a verification-gap design defect per the prior bullet — build the fixture inside the PR rather than deferring to manual verification.

### Releasing iOS

**SHIPPED + verified end-to-end (`ios/1` = 0.1.0 uploaded to TestFlight, 2026-06-30).** `scripts/release-ios.sh` + `.github/workflows/release-ios.yml` mirror the Android release model. Flow: `./scripts/validate-ios.sh` (writes `.claude/.ios-validation-passed`) → `./scripts/release-ios.sh --check` → `--confirm-tag ios/N`. (Releasing from a worktree session? See § "Releasing from a git worktree" — `--check`'s printed command needs `--confirm-hash` appended.) The tag `ios/N` sets `CFBundleVersion = N`; `MARKETING_VERSION` (X.Y.Z, from `project.yml`) drives the `MobileGarage/iosApp/CHANGELOG.md` gate. Uploads to **TestFlight Internal only**.

**Full runbook — Apple/App Store Connect/Firebase setup, the secret-vs-committed map, build-numbering, and every gotcha: [`docs/IOS_RELEASE_SETUP.md`](docs/IOS_RELEASE_SETUP.md).** Load-bearing points:

- **Launch smoke gate (added 2026-07-24): compiling is not launching.** `scripts/ios-launch-smoke.sh` fresh-installs the built app on a simulator, cold-launches, asserts the process survives 10s, screenshots, then warm-relaunches and asserts again; on failure it dumps the `GarageControl-*.ips` crash report and exits non-zero. It runs in `validate-ios.sh` + `ios-ci.yml` (Debug) and — the actual TestFlight gate — in `release-ios.yml` against a **Release-config simulator build BEFORE the archive step**, so a launch-crashing build aborts the release before anything reaches App Store Connect. The release lane runs it TWICE: newest runtime + an **iOS 16.4 (deployment-target) leg** — the ios/7 crash (below) reproduced ONLY on iOS 16.x, invisible on newer runtimes. Known residual gaps (signed-in-only, device-only, upgrade-state crashes): [`docs/IOS_RELEASE_SETUP.md`](docs/IOS_RELEASE_SETUP.md) § Launch smoke gate.
- **`self!` is BANNED in iosApp Swift; TestFlight crash logs are CLI-fetchable.** Empirical (ios/7, fixed in 0.1.1/#1123): `HomeViewModelWrapper.init` registered `for await` Tasks as `[weak self]` + `self!` — `StateObject(wrappedValue:)` re-evaluates its autoclosure on every view init but keeps only the first object, a discarded wrapper's Task ran after dealloc, and the force-unwrap crashed EVERY launch on iOS 16.3.1 (iPhone X) while iOS 18/26 sims stayed green. Safe pattern: `guard let stream = self?.<flow> else { return }` + `self?.` per iteration. Enforced by `scripts/check-ios-self-force-unwrap.sh` (validate-ios.sh step 1 + ios-ci.yml). To pull tester-shared TestFlight crash logs from the command line: `gh workflow run ios-crash-feedback.yml` (uses the CI-held ASC key; how this crash was root-caused).
- **CI signs from a STORED cert, not cloud signing (landed 2026-08-01 in #1191; the first release it actually signed was `ios/14`, 2026-08-18).** `-allowProvisioningUpdates` mints an Apple Distribution certificate on demand, and Apple caps those at a small number per account (commonly two; the portal is the authority) — so a job that creates one per release eventually fails every release at archive with `Your account has reached the maximum number of certificates` (plus a knock-on `No profiles for 'com.chriscartland.garage' were found`, which is Xcode falling back to Development signing). **Nothing reaches App Store Connect when this fires** — export/upload are skipped and the build number stays free (empirical: after `ios/12` AND `ios/13` both failed, the CI pre-flight still reported `Highest existing build on App Store Connect: 11`). Re-running the same tag only helps when the fix is **outside the repo** (a secret, a portal action): a tag-triggered workflow runs the workflow file **from the tagged commit**, so any fix to `release-ios.yml` itself needs a NEW tag. The cert + profile now live in `IOS_DIST_CERT_P12_BASE64` / `IOS_DIST_CERT_PASSWORD` / `IOS_PROVISIONING_PROFILE_BASE64` and are imported into a throwaway keychain. A cert minted by cloud signing **cannot be exported later** — its private key died with the runner — so recovering from the cap means generating a fresh cert locally. **Try creating it BEFORE revoking anything**: cloud signing's managed certs sit in their own bucket, and on 2026-08-18 the portal listed exactly one `Distribution Managed` cert yet still accepted a brand-new manual *Apple Distribution* cert with no revocation at all. Full runbook incl. expiry: [`docs/IOS_RELEASE_SETUP.md`](docs/IOS_RELEASE_SETUP.md) § "Signing: stored cert". The ASC API key is still required (the export step uploads with it); its Admin role was needed for cloud signing and is left in place — an App Manager key archived fine but failed export with `Cloud signing permission error` (empirical: `ios/1` attempt 1).
- **`PROVISIONING_PROFILE_SPECIFIER` must NEVER go on the `xcodebuild` command line (`ios/13`, fixed in #1226).** Command-line build settings apply to **every target in the build graph**, so all ~20 Swift Package dependencies inherit the profile and the archive dies ~20 times over with `Firebase_FirebaseAuth does not support provisioning profiles, but provisioning profile "…" has been manually specified`. It is the **only** signing setting the packages reject — `CODE_SIGN_STYLE` / `DEVELOPMENT_TEAM` / `CODE_SIGN_IDENTITY` are fine there, and the command line is the only level that outranks the `CODE_SIGN_STYLE: Automatic` baked into `project.yml`. So the specifier alone is written to a gitignored `MobileGarage/iosApp/Signing.local.xcconfig`, pulled in by an optional `#include?` from `Secrets.xcconfig` (same pattern as `Secrets.local.xcconfig`) — a **target** xcconfig is read only by that target. **Moving all four into the xcconfig does NOT work:** Xcode precedence puts target `.pbxproj` settings **above** the target xcconfig, so `Automatic` wins while the specifier still lands and the archive fails with `conflicting provisioning settings` (verified locally before #1226 was pushed). The file being absent locally is what keeps a local Xcode build on Automatic signing, needing no distribution profile.
- **A local archive cannot verify CI's signing.** CI imports the `.p12` into a throwaway keychain and runs `security set-key-partition-list -S apple-tool:,apple:,codesign:`; a local run uses your **login** keychain, a different mechanism. Driving `codesign` from a headless shell against the login keychain fails with `errSecInternalComponent` — an unanswerable GUI authorization prompt — which says nothing about CI either way. Local archives are still worth running to catch *configuration* errors (they caught both #1226 bugs), but do not try to close a keychain-path question locally, and do not loosen the login keychain's ACLs to try.
- **Deploy-capable creds live ONLY in GitHub Actions secrets** (`APP_STORE_CONNECT_KEY_ID` / `_ISSUER_ID` / `_KEY_P8`, `GARAGE_SERVER_CONFIG_KEY`) — never on a dev machine, by design. So pushing an `ios/N` tag → the workflow is the single credentialed deploy path. `release-ios.sh --check` is **git-tags-only advisory**; the **CI pre-flight** (`scripts/asc-latest-build.rb`, runs first, fails fast + loud) is the authoritative build-number gate. Do not re-introduce a local App Store Connect key.
- **An Apple agreement can gate every App Store Connect call — and the pre-flight is where it shows.** `ios/18` (2026-10-03) failed the build-number pre-flight with `HTTP 403 FORBIDDEN.REQUIRED_AGREEMENTS_MISSING_OR_EXPIRED` ("This request requires an in-effect agreement that has not been signed or has expired"): Apple had issued an updated agreement and refuses the API until the **Account Holder accepts it in App Store Connect**. The workflow's error text blames the API-key secrets; it is not the key. Nothing is archived or uploaded, so the build number stays free; after accepting, **re-run the same tag's run** (`gh run rerun <id>`) rather than cutting a new tag. Runbook: [`docs/IOS_RELEASE_SETUP.md`](docs/IOS_RELEASE_SETUP.md) § Build numbering.
- **App Store Connect silently renumbers a duplicate build** instead of failing (that's how `ios/1` landed as build 2 after a manual upload took build 1). The CI pre-flight aborts on a collision with the exact number to use. Tag N and the build number can drift when a build is uploaded out-of-band; `--confirm-tag` accepts any strictly-higher `ios/N` (skip-ahead) so you can push the number CI names. **Never write the next release tag into any doc — look it up when releasing** (it drifts the moment a release lands): `git tag -l 'ios/*'` for the highest git tag, and the CI pre-flight (`scripts/asc-latest-build.rb`) is authoritative for the next free build number on App Store Connect, which can run *ahead* of the git tags when a build was uploaded out-of-band or a release failed after archiving. Same rule for `android/N` and `server/N` — the release scripts' `--check` computes the next tag from git; don't hardcode it.
- **The iOS app icon must be a 1024×1024 OPAQUE (no-alpha) PNG** or App Store Connect rejects the upload (missing 1024 marketing icon / `CFBundleIconName`). Committed at `iosApp/GarageControl/Assets.xcassets/AppIcon.appiconset/`; rendered from `distribution/playstore/src/icon.svg` (`qlmanage` → flatten opaque). Verify with `actool` (command in the runbook).
- **TestFlight can't target the simulator** (the artifact is device-arch/device-signed; no TestFlight app on the simulator). Simulator testing = Xcode ⌘R directly; real push *delivery* needs a physical device.
- **CI must build with the iOS 26 SDK (Xcode 26+) — both iOS workflows pin `runs-on: macos-26`.** As of mid-2026 Apple rejects any App Store Connect upload not built with the iOS 26 SDK; `macos-latest` still resolved to Xcode 16.4 / iOS 18.5 SDK on 2026-07-01 and the `ios/3` upload was rejected at validation (*"must be built with the iOS 26 SDK"*) — the archive + cloud-sign steps passed, so it's a pure infra gate, not a code issue. `release-ios.yml` + `ios-ci.yml` pin `macos-26` (GA since 2026-02-26, default Xcode 26.5); the archive step logs `xcodebuild -version`. `ios/1` (2026-06-30) predated this enforcement. Full note: [`docs/IOS_RELEASE_SETUP.md`](docs/IOS_RELEASE_SETUP.md) § "Runner Xcode / iOS 26 SDK requirement".

### Releasing Wear OS

The Wear app (`MobileGarage/wearApp/`) shares the phone's applicationId and ships on the **Wear form-factor track of the same Play listing**. Canonical runbook (architecture, release lane, Play Console bootstrap, follow-ups): [`docs/WEAR_OS.md`](docs/WEAR_OS.md).

**The watch has TWO voice surfaces, and which is which is carried by TYPES, not by configuration (0.6.0+).** The mic on the door screen is **LIVE** — `WearLiveVoiceViewModel` drives the shared `VoiceCommandController` / classifier / gate against `RemoteButtonVoiceCommandEnvironment`, so a committed command presses the real garage button. Settings → Simulated voice is a **rehearsal** — `WearSimulatedVoiceViewModel`, same loop, `SimulatedVoiceCommandEnvironment`, no route to the button at all. (Until 0.5.4 the watch had only the simulated one; promoting it was the maintainer's explicit call on 2026-07-31, which is the bar for changing this again in either direction.)

The safety design is that **there is no `VoiceCommandEnvironment` binding in the Wear graph**. Each surface constructs its own environment literally, so the two are separated by a declared type at the call site rather than by a provider anyone could re-bind. Do **not** collapse them back into one ViewModel taking an environment — that trades a compile-time guarantee for a convention. Five tests enforce it: `WearSimulatedVoiceViewModelTest.cannotReachTheRealRemoteButton` (constructor reflection — note it also forbids `ObserveDoorEventsUseCase`, so the rehearsal cannot even be *gated* on the real door), `.theLiveSurfaceDoesReachTheRealRemoteButton` (the inverse — without it, deleting voice control outright would make every safety test pass more comfortably), `WearComponentGraphTest.theTwoVoiceSurfacesAreDistinctTypes`, `VoiceStringsTest` (every action-describing state must be worded per surface), and `:usecase`'s `SimulatedVoiceCommandEnvironmentTest`.

**One confirm gesture, two ways to start it (0.6.1).** Holding the door and speaking to the mic are the SAME interaction from the moment the ring starts sweeping: same 2s duration, same midpoint cue, same `ConfirmRing`, same haptic constant at every point of the journey (`GESTURE_START` / `CLOCK_TICK` / `CONFIRM`×2 / `GESTURE_END` / `REJECT`), and **cancellable right up to the moment the ring closes** — the midpoint buzz is pacing, not a point of no return. Both durations derive from `WearConfirmTiming.RING_JOURNEY_MILLIS`; **do not write the number twice** (they drifted to 2s vs 3s from 0.3.0 until 0.6.1, which made the ring mean two different things). `WearConfirmParityTest` pins the clock and every cue pair, plus a positive control that Committed and Refused still feel *different* — otherwise a `constantFor` returning one value for everything would pass the whole parity suite vacuously. The one deliberate asymmetry is the input: a hold is sustained so abandoning it is passive (lift your finger), voice is fired so abandoning it is active (tap anywhere). Full table: [`docs/WEAR_OS.md`](docs/WEAR_OS.md) § "One ring, two ways to start it".

**A third way to start it, for people who cannot hold (strategy 2.2).** A screen reader gets two custom actions on the door — *Arm the remote*, then *Confirm* — wired to `WearHomeViewModel.onAccessibilityArm` / `onAccessibilityConfirm`, which drive the SAME `ButtonStateMachine` two-tap path as the hold with the same confirmation window: arming without confirming times out, confirming without arming does nothing, and only the action that applies right now is offered (`stateDescription` says "Armed" in between). **Never make the door `clickable`** — a single activation would swap the strongest guard on the watch for the weakest gesture available to it. `HeroDoorAccessibilityTest` reads `GarageDoorTarget`'s source and refuses `.clickable(` / `onClick =` / `Role.Button`, with a positive control.

**Haptics are the interface when the wrist is down (0.6.2).** Every tap AND every outcome on the voice surface has its own cue, and no two share a constant — `VoiceListening` (VIRTUAL_KEY, mic opened) / `VoiceArmed` / `VoiceHalfway` / `VoiceCommitted`×2 / `VoiceAborted` (a countdown **or** a live mic that you stopped) / `VoiceRefused`. Weight tracks stakes. `WearConfirmParityTest.everyVoiceMomentHasItsOwnFeel` fails on any collision. **The failure mode to design against is silence, not a wrong buzz**: a tap that registered nothing feels exactly like one that registered and misfired, and the user's instinct is to tap again — wrong on a surface that opens a garage. Two such silences existed until 0.6.2 (opening the mic, and cancelling before speaking). An outcome *expiring by itself* stays silent on both surfaces, deliberately: the user did nothing, and a buzz there would fire after every refusal.

**Leaves are moments, not places (0.6.2).** `WearDestination.survivesBackgrounding` is true only for `Home`; leaving the app dismisses any voice leaf, and the destination is `remember` (not `rememberSaveable`) so process death cannot restore one. *Arriving* on the voice screen is what opens the microphone, so a restored leaf is an inert screen the app reopens onto.

**The watch face keeps saying it after the wrist drops (0.10.0).** A press in flight or a door in motion puts the platform's ongoing-activity indicator on the watch face (the app's icon, whose status reads "Waiting for the door" / "Opening"; the face draws the icon, not the sentence) from `DoorActivityService`, driven by `WearHomeViewModel.doorActivity`: the SAME typed decision (`DoorActivity.current`) and the SAME bounded window as `keepScreenOn`, so the chip can never outlive the app's reason to keep watching. Two things had to change for it to be true rather than decorative: the poll loop now outlives `onHidden` while an activity is in progress (otherwise a wrist that dropped mid-press never saw the door move, and the chip would have gone quiet about a door that had opened), and a spoken press counts as a press. Read-only like every glance surface (`DoorActivitySafetyTest`); `POST_NOTIFICATIONS` is asked for from Settings ("Door progress"), never mid-press; the `ongoing_waiting` emulator stage photographs the chip on the face, which is the only proof the chain reaches the wrist. Design: [`docs/WEAR_OS.md`](docs/WEAR_OS.md) § "The watch face still says".

**The simulation announces itself four independent ways**, because one is missable on a wrist: a persistent `SIMULATION` marker present in every state (including the listening takeover that hides everything else), an **azure ring** instead of the real one's white (`WearRingColors.simulated` — hue is what reads while the ring is moving and the words are not), conditional wording throughout ("Would open the door", ending in "Nothing was sent"), and a door line labelled "Demo door". Signals 1 and 2 are the ones that work without reading, which is the case that matters. Keep the rehearsal **in Settings**, never beside the door: the mic on the door screen is the real control, so the pretend one must not sit where a hand reaching for it might land. Design: [`docs/WEAR_OS.md`](docs/WEAR_OS.md) § Voice.

Use `./scripts/release-wear.sh` — same `--check` → `--confirm-tag wear/N` model as the other lanes (validation marker + `wearApp/CHANGELOG.md` gate; versionName in `wearApp/version.properties`). Tag `wear/N` builds versionCode `1000000 + N` (offset keeps Wear codes disjoint from the phone's `android/N` codes in the shared package). The guardrails hook blocks pushing `wear/N` refs outside the script.

**Bootstrap COMPLETE (2026-07-22):** `wear/2` (0.1.1, versionCode 1000002) deployed to the Play **`wear:internal`** track fully automatically (`wear/1` was the one-time manual upload; the track identifier was confirmed via the `play-track-snapshot` log and `WEAR_PLAY_UPLOAD_ENABLED` is `true`). Watch visibility additionally required the app-level **Wear OS opt-in + Google quality review** (Advanced settings → Form factors) — approved 2026-07-22, after which 0.1.1 installed from Play on a physical Pixel Watch 4; see `docs/WEAR_OS.md` for the full gate description. `release-wear.yml` also always uploads the signed AAB as a **1-day CI artifact** (an expired artifact is regenerated by re-running the same tag's workflow run — no new tag needed), and sends `distribution/wear-whatsnew/` as release notes. The snapshot resolver maps wear versionCodes (1000000+N) back to `wear/N` tags. Wear release builds have **R8 minification deliberately OFF** (ADR-020 keep rules not yet ported/verified for Wear) — fine for internal testing, revisit before wider rollout.

## Documentation

Detailed project documentation lives in `MobileGarage/docs/`:

- [Architecture](MobileGarage/docs/ARCHITECTURE.md) — System overview, Android layers, data flows, DI, state management
- [Decisions](MobileGarage/docs/DECISIONS.md) — Architectural decision records (ADRs): server-centric design, tech stack, testing philosophy, migration targets
- [Migration](MobileGarage/docs/MIGRATION.md) — Phased roadmap toward battery-butler tech stack (kotlin-inject, Ktor, clean architecture, KMP)
- [Testing](MobileGarage/docs/TESTING.md) — CI stability plan, testing phases, priority order
- [Library Bugs](MobileGarage/docs/library-bugs/) — Known third-party library bugs with mitigations
- [UI gallery](MobileGarage/ui-gallery/README.md) — local keyboard-driven viewer of the committed UI captures across Android/iOS/Wear (`open MobileGarage/ui-gallery/index.html`). `manifest.yaml` is the curated source; **after any screenshot refresh run `python3 scripts/generate-ui-gallery.py`** to re-resolve the hash-suffixed Android reference filenames into `manifest.js` (`--check` verifies without writing)

Cross-component runbooks in `docs/`:

- [Dependency Upgrades](docs/DEPENDENCY_UPGRADES.md) — Sequencing playbook for multi-PR upgrades: 4-bucket framework (docs / pre-submit / runtime / deploy), per-class risk register, operational gotchas, and the "stay on Node 22" decision with tripwire to revisit. Read this before starting any dependency-upgrade sweep.
  - **Dependabot posture (2026-06-29):** configured **minor/patch only** (majors are `ignore`d — handle them by hand via this playbook; **don't merge a dependency major to clear the backlog**). **A red Android-side Dependabot PR is almost always a secret artifact, not a real break:** GitHub withholds repo Actions secrets from Dependabot-triggered runs, so the `google-services.json` decrypt no-ops and every Android job fails at `processGoogleServices`. CI handles it (`.github/actions/setup-android` drops in a committed placeholder `google-services.json` when there's no encrypt key — since #1049 the placeholder also carries a `com.chriscartland.garage.benchmark` client so `processBenchmarkGoogleServices` passes too; the **Build Release AAB** job — which also needs the real signing keystore — is skipped on Dependabot runs, and the `if: always()` `Android CI Complete` gate tolerates the skip). So: triage by whether CI is *genuinely* red (real breakage) vs. the secret artifact; enable auto-merge on green minor/patch PRs (`gh pr merge --auto` errors if the PR is already mergeable — use a plain `--squash --delete-branch` to merge it now). npm PRs are unaffected (Firebase CI needs no Android secrets). iOS CI is **not** made Dependabot-resilient (non-required, so it doesn't block).
  - **A GREEN Dependabot PR can still break iOS main — the KMP KLIB-ABI trap (2026-07-05, #1033 → fix-forward #1053).** Any KMP dep consumed from `commonMain` whose new version ships iOS KLIBs built with Kotlin 2.2+ compiles fine on the Android/JVM side (every REQUIRED check passes, auto-merge fires) but fails `:*:compileKotlinIosSimulatorArm64` with `KLIB resolver ... incompatible ABI version` — only the non-required iOS CI goes red, post-merge. Empirical: kermit 2.1.0 (Kotlin 2.2.0), androidx.datastore 1.2.1 (2.2.20), androidx.sqlite 2.7.0 (2.3.20) — all three now pinned in `libs.versions.toml` + `dependabot.yml` ignores; unpin with the Kotlin 2.2+ bump. **Before merging a group bump that touches ANY commonMain dep, run `MobileGarage/gradlew -p MobileGarage :iosFramework:iosSimulatorArm64Test` locally** — CI stops at the first broken module, so one local run can reveal more casualties than the CI log shows.

## Safety Rules

### FCM Push Notifications
Push notifications are the hardest feature to verify in production. If topic names or payload parsing change, notifications silently stop working with no visible error.
- Never change FCM topic name format or payload key names without explicit user approval
- Verify contract tests pass before modifying: `FcmTopicTest`, `FcmPayloadParsingTest`
- Wire-contract fixtures pin the payload Map<String, String> shape across server + Android (PR #842, 2026-05-23): `wire-contracts/fcmDoorEvent/payload_{closed,open,opening}.json` and `wire-contracts/fcmButtonHealth/payload_{online,offline,online_with_lastpoll}.json`. Server tests (`EventFCMTest.ts`, `ButtonHealthFCMTest.ts`) `deep.equal` against the loaded fixture; Android `FcmPayloadParsingTest.fixturePayload*Parses` loads the same JSON as `Map<String, String>` and asserts the parse. A unilateral rename on either side breaks at least one half.
- FCM-related code: `FCMService`, `DoorFcmRepository`, `FcmPayloadParser`, topic subscription flow
- **Reliability findings** (delivery gaps + fixes) for both push data and the open-door notification: [`docs/NOTIFICATION_RELIABILITY.md`](docs/NOTIFICATION_RELIABILITY.md) — includes the settled **recommended final architecture** (additive, version→topic isolation, warning stays OS-rendered, Phase 2 parked) + a **manual-testing/live-diagnosis runbook** (project `escape-echo`, the door-topic FCM `validateOnly` sends, and the Firestore reads for device check-in status). **Shipped:** at-most-once send (R5, `server/30`); foreground-drop + no-app-channel (R6+M4, Android `2.20.0`/`android/252`, released to internal — the foreground warning renders via `DoorNotificationPresenter.showWarning`, and warning+resolved share one app-owned HIGH "Garage door" channel + `ic_notification_garage` icon + `(tag,id)` slot via manifest `default_notification_channel_id`/`_icon` + an eagerly-created channel); tap-to-open (M5, Android `2.20.1`). **Remaining:** manual-only staleness recovery (R1), runtime topic change (R2).
- **Snooze from the warning itself (strategy 3.5).** The app-built open-door warning on Android carries a **Snooze 1 hour** action (`DoorNotificationPresenter.showWarning` → `SnoozeActionReceiver`, a manifest receiver, `exported=false`, self-closing so no intent filter can get in), and iOS registers a `UNNotificationCategory` (`DoorWarningCategory`, `DOOR_WARNING`) with the same action; the server stamps `aps.category` on the warning (`OldDataFCM.getDoorNotClosedMessageFromEvent`'s `apns` block — additive, FCM applies it to Apple devices only, and NO `alert` is set so the `notification` block still drives the title/body old apps render), pinned on both ends by `wire-contracts/fcmDoorWarning/apns_category.json`. **The iOS action appears only once a `server/N` carrying the category is deployed** (merging deploys nothing). Both handlers are the same four lines — Room's first emission for the door event (the cold-process read the widget and the intent use), the shared `SnoozeNotificationsUseCase` with `HOURS_1`, and `SnoozeAction.of(result)`, the one mapping from a snooze result to a worded outcome, which the Settings sheet now uses too — then word it: a success REPLACES the warning card ("Snoozing until 3:42 PM"; the door is still open but the user just said they know), a failure sits BESIDE it (the warning still stands). The action requires an unlocked device on both platforms (`setAuthenticationRequired(true)` / `.authenticationRequired`). Read-only like every non-screen surface: `SnoozeActionReceiverSafetyTest` and `NotificationActionTests` scan the handlers' sources for any route to the button, with positive controls. The OS-rendered *background* warning on Android cannot carry an action (FCM draws it); only the foreground app-built one does, which is where relaxed-A leaves it by design.
- **App-built notifications need an explicit `contentIntent` or tapping does nothing.** FCM auto-attaches a launch intent only to **OS-rendered** notification-payload messages; any `NotificationCompat`-built notification (`DoorNotificationPresenter`, `TestNotificationPresenter`) must `setContentIntent(PendingIntent.getActivity(..., MainActivity, FLAG_IMMUTABLE))` itself. Caught on-device in 2.20.1 — the background warning opened the app but the app-built foreground warning / resolved / sandbox didn't.
- **Test-notification sandbox** (diagnostic, shipped 2.18.0 / `android/251`): a flag-gated (`featureFunctionList`), purely-additive Function List feature that prototypes app-built notifications + a dedicated channel + `tag`-based inline replace, isolated from the production door path — a **permanent diagnostic tool; do not roll it back**. Send a test push with `scripts/send-test-notification.sh <testNotification-topic>` (gcloud + curl, `--help`). The "Resolved: door was open X min" feature — **Phase 1 (additive resolved-on-close) is ENABLED + LIVE (since 2026-06-22; confirmed still live 2026-06-28)**: `server/31` (#903) was deployed 2026-06-22, the Android client shipped in `2.20.2` (internal, flag-agnostic), and the maintainer set the live config flag `resolvedOnCloseEnabled` = `true` that day, so the resolved **fires in production**. Revert is instant: flip the flag `false` (no redeploy). (It sat briefly parked from 2026-06-16 until the 06-22 flag flip.) **Phase 1 inline-replaces only a FOREGROUND warning** — since R6+M4 (Android `2.20.0`) the warning and resolved share one "Garage door" channel + icon + `(tag="garage_door", id=7001)` slot, so a warning shown while the app is foregrounded is replaced in place by the resolved. A warning shown while **backgrounded** is OS-rendered with FCM's own tag, so the resolved still **coexists** with it (two cards) — but they now look like one feature (same channel/icon/heads-up). Full replacement of the background warning needs **Phase 2** (app-built warning, moves push-data onto `door_open_v2-` — still deferred). The resolved flag was parked from 2026-06-16 on the principle that the years-good existing warning shouldn't be disturbed for an additive nice-to-have (R6+M4 hardened that warning first); the maintainer enabled it 2026-06-22, so the two-card coexistence with a backgrounded warning is now the live production behavior. Full design, the as-shipped limitations, and Phase 2: [`docs/RESOLVED_NOTIFICATION_PLAN.md`](docs/RESOLVED_NOTIFICATION_PLAN.md). Reliability findings + the miss-vs-duplicate posture: [`docs/NOTIFICATION_RELIABILITY.md`](docs/NOTIFICATION_RELIABILITY.md).
- **Single-card "relaxed-A" — ENABLED + LIVE in production since 2026-07-03; the go-forward instead of Phase 2.** Rather than Phase 2's risky "move the warning to app-built data-only" (which drags the primary state-sync onto a new topic → silent-dark risk), the relaxed-A design gets the never-woken single card by keeping the warning OS-rendered and just (a) tagging it and (b) making the resolved a combined notification+data message on `door_open_v2-` sharing that tag, so the OS collapses them. Two live flags (both **flipped `true` 2026-07-03** via `set-config-flag.sh`; shipped dark in `server/32`/`server/33`; verify with `--list`): **`warningReplaceTagEnabled`** (tags the `door_open-` warning; the ONLY old-app-observable change — stacking→replace-to-latest) + **`resolvedNotificationPayloadEnabled`** (combined resolved). No Android release was needed to activate — the installed `2.20.2` already handles both (foreground app-built / background OS-rendered). Revert = flip either flag `false` (instant, no redeploy). A multi-agent impossibility proof (strict zero-old-app-change makes the never-woken single card impossible) + the relaxed-A design + the adversarial verification (no old-app degradation) live in [`docs/RESOLVED_NOTIFICATION_NO_COMPROMISE.md`](docs/RESOLVED_NOTIFICATION_NO_COMPROMISE.md). **Device gate: PASS on Pixel (2026-07-02)** via the sandbox `--mode notification|combined` — a same-tag warning replace re-alerts (→ no old-app degradation), and warning→combined-resolved collapses to one card. Gated on Pixel only — if a non-Pixel OEM (Samsung/Xiaomi) later becomes a primary notification device, re-run the re-alert gate there (a non-conformant ROM could silently update a warning without re-alerting). Enabling `resolvedNotificationPayloadEnabled` has a known accepted tradeoff — see next bullet.
- **Android 8+ (Oreo): CHANNEL importance overrides per-notification priority — you cannot quiet an OS-rendered notification with `notification_priority` / `setPriority`.** The Pixel gate confirmed a `PRIORITY_LOW` combined-resolved still heads-up/buzzes because it lands on the HIGH "Garage door" channel (via the manifest `default_notification_channel_id`). So the combined resolved uses **HIGH** delivery priority (for reliable never-woken Doze arrival) and the buzzing all-clear is **accepted**; a silent all-clear would need a **dedicated lower-importance channel** (app-created + `channel_id` on the payload), deferred. General rule: to change heads-up/sound behavior for an OS-rendered FCM notification, change the CHANNEL, not the priority field. The sandbox (`scripts/send-test-notification.sh --mode notification|combined --tag ...`) is the device-gate tool for any same-tag replace / re-alert / cross-topic-collapse question.

### Voice and shortcuts only LOOK (strategy 3.4)

iOS has exactly one App Intent — `DoorStatusIntent` ("Is the garage door open in Garage Control?") — and Android has two static app shortcuts (`res/xml/shortcuts.xml`: Door history, Snooze notifications). **None of them can act on the door, deliberately**: a spoken sentence or a long-press-menu tap is a single, unconfirmable gesture, and acting by voice on iOS would also skip the `doorCommand` third gate the phone and watch voice paths consult. Do not add an action intent or a "press" shortcut.

- **iOS.** The intent runs in the app's own process (`openAppWhenRun = false`), reads through `IntentGlanceStatus` (`iosFramework`, the twin of Android's `WidgetGlanceStatus`: local store first so a cold process never says "No signal" over a populated cache, one bounded refresh whose failure is carried into the verdict as "not confirmed" rather than thrown), and words the shared `GlanceStatus` in `DoorStatusWords` — headline, warning, subline, the same three parts the widget draws. The door word is `DoorHeadline.label` (`Features/Home/DoorHeadlineLabel.swift`), which the Home screen now reads too, so Siri cannot name a door differently from the screen it would open. `DoorStatusIntentTests` (in the snapshot-test target, run with `-only-testing:GarageControlSnapshotTests/DoorStatusIntentTests`) reads the intent's source and refuses any reference to the button, with `HomeViewModelWrapper.swift` as the positive control. `NativeComponent` hands out a reader that holds no memory of its own: whether the last fetch failed is the repository's `currentDoorFetchFailures`, shared with the app's poll, and the intent refreshes before it answers so what it reads is normally its own attempt.
- **Android.** A shortcut names a `LaunchTarget` (`HOME` / `HISTORY` / `SNOOZE`, no `PRESS`) in one intent extra; `MainActivity` reads it in `onCreate` (the launcher starts shortcuts with `CLEAR_TASK`, so `onNewIntent` never sees one) and seeds the Nav3 back stack from `LaunchTarget.stack`, which is **always Home-rooted** because `TabNavigation`'s model is "back from a tab reveals Home" — a stack rooted elsewhere would exit on the first back press. `SNOOZE` seeds the same `openSnoozeOnProfile` hand-off Home's own button uses. `LaunchTargetTest` pins the target set to exactly three; `ShortcutsResourceTest` reads the XML and pins every shortcut to `MainActivity` + the per-variant package + exactly one extra naming a declared target, plus the manifest `android.app.shortcuts` meta-data, with a pressing-shortcut positive control. `android:targetPackage` is the `shortcut_target_package` resValue from `build.gradle.kts` because `res/xml` cannot see manifest placeholders and debug builds carry `.debug`.
- **Clock text has one home on iOS.** `Core/ClockWords.swift` holds the formatters the Home since-line, the History times and the intent's spoken "since" all use (they were three private copies). Which FORM is still the shared `SinceStatusMapper` decision; only the localized template is the platform's.

### iOS simulator testing — the remote button is the only physical action; never tap it

The iOS app (`MobileGarage/iosApp/`) shares the Android business logic via `:iosFramework`, so the **remote garage button is the only path that operates the real door.** It is well-guarded — verified 2026-06-24:
- **Auth-gated before any network call.** `PushRemoteButtonUseCase` returns `ActionError.NotAuthenticated` if `authState != Authenticated` *before* touching the repo/server. While the app is signed out, the button is inert.
- **Two deliberate taps.** The shared `ButtonStateMachine` is `Ready --tap--> Preparing --> AwaitingConfirmation --tap--> SendingToServer`. The first tap only arms; the command sends on the *second* tap. Auto-cancels back to `Ready` after the confirmation timeout.

**Rule for simulator / local testing: never tap the Home "Tap to open / close" button while signed in.** When verifying signed-in flows, stay on other tabs (Profile/History/Diagnostics) and treat the remote button as off-limits — leave exercising it to the user, who can see the physical door. Everything else is safe to drive (door status, history, nav, settings, sign-in itself, screenshots).

**FCM-receive testing is the *opposite direction* and is safe.** Pushing a fake door-state message (`simctl push` with `type/timestampSeconds/...`) flows `FcmPayloadParser → ReceiveFcmDoorEventUseCase → insertDoorEvent → local cache → STATUS label`. It only updates the displayed door *state*; it never sends a command to the ESP32. (Caveat: `simctl` silent `content-available` push is unreliable and may not reach `didReceiveRemoteNotification` at all — so a non-effect is inconclusive, not proof the path is broken. Real delivery is a device/Phase-G check.)

### iOS local verification + the iosFramework-spotless / non-required-iOS-CI traps

The local toolchain works (Xcode 26.5 + xcodegen + simulators), so iOS changes can be verified locally before pushing: `cd`-free `xcodegen generate --spec MobileGarage/iosApp/project.yml --project MobileGarage/iosApp` then `xcodebuild -project MobileGarage/iosApp/GarageControl.xcodeproj -scheme GarageControl -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' build CODE_SIGNING_ALLOWED=NO`, then `simctl install`/`launch`/`io screenshot`. A pre-build Run Script rebuilds `shared.framework` via Gradle (slow first time; pass `OVERRIDE_KOTLIN_BUILD_IDE_SUPPORTED=YES` to skip it when only Swift changed). Reading SKIE's emitted `…/build/skie/.../*.swift` + the framework `Headers/shared.h` gives the exact Swift conformance contract (this is how the bridge `__`-prefixed-async + `SkieSwiftOptionalFlow` shapes were pinned).

**Runtime verification on the simulator has three traps that read as "the feature is broken" when the code is fine** (each cost real time on 2026-08-24 and together produced a false bug report that was only retracted after side-by-side builds): (1) a **headless simulator never activates the scene** — `simctl boot` without Simulator.app open leaves the app `.inactive` forever, so `scenePhase`/lifecycle-driven behavior never starts; open the Simulator UI before trusting a negative result. (2) On a fresh install the **notification-permission alert holds the scene inactive** — visibility-gated behavior genuinely hasn't started while it's up; pre-grant with `applesimutils --booted --bundle com.chriscartland.garage --setPermissions notifications=YES`. (3) `log stream` needs **`--level debug`** or Kermit's `Logger.d` output is silently absent. Full runbook + expected log sequences: [`docs/DOOR_UPDATE_STRATEGY.md`](docs/DOOR_UPDATE_STRATEGY.md) § Verification. The general lesson: unit tests that INJECT a platform signal (e.g. `AppVisibilityState`) prove the logic given the signal and say nothing about whether the platform emits it — that gap closes only by running the app.

Three traps for iOS PRs:
- **`iosFramework` Kotlin IS covered by the Android required check.** `Android Checks / Formatting & Static Analysis` runs `:iosFramework:spotlessApply --check`, so an "iOS-only" PR that edits `iosFramework/src/**/*.kt` can fail a **required** Android gate on formatting. Run `./gradlew -p MobileGarage :iosFramework:spotlessApply` (or full `validate.sh`) before pushing iOS-Kotlin changes. #915 was blocked on exactly this (a multi-line fun that spotless wanted as a one-liner).
- **iOS CI (`Build iOS app + framework test`) is NOT a required check.** With auto-merge on, a PR merges as soon as the *required* (Android/Firebase/Script/Doc) checks pass — iOS CI often finishes *after* the merge. #912/#913/#915/#936/#937 all merged before iOS CI completed (all came back green because each was verified locally first). Mitigation: verify locally, and watch the iOS CI run to catch a post-merge red and fix-forward. Same root cause as the `NativeComponent` three-DI-component trap above.
  - **Confirm the iOS-CI outcome with `gh run view <id> --json status,conclusion`, NOT the `gh run watch --exit-status` exit code.** Empirical (#961): `gh run watch --exit-status` returned **exit 0** while the run had actually concluded **`failure`** — the watch exit code is unreliable for pass/fail. Always read back `conclusion` explicitly (same spirit as "trust validate.sh's printed markers, not the exit code").
  - **`Run iosFramework simulator tests` flakes on Gradle daemon startup.** A red on that step whose log shows `The daemon has terminated unexpectedly on startup attempt #1` + `A build operation failed` on `:iosFramework:iosSimulatorArm64Test` — with **no** `Test Case … failed` / no assertion failure — is an **infra flake**, not a regression (#961 hit this on a pure-Swift PR that can't even touch the Kotlin tests). Confirm `main` is healthy by running it locally: `MobileGarage/gradlew -p MobileGarage :iosFramework:iosSimulatorArm64Test --rerun-tasks` (`NativeComponentTest`, 40 tests). Don't fix-forward a flake; verify-then-move-on. **Second flake signature, same step, same protocol** (#1209, 2026-08-15): `Multiple entries with same key: N=…TestOutputStore$Index@…` + `BUILD FAILED` with no compile error (`e:`) and no failed test case — Gradle test-result-store corruption on the runner, not a regression. The local `--rerun-tasks` run is the health check either way.
- **SKIE does not bridge Kotlin default arguments.** A shared `fun f(x, y, z = default)` consumed from Swift fails the **iOS compile** with *"missing argument for parameter 'z'"* — Swift sees only the full-arity signature. Provide an explicit overload (`fun f(x, y) = f(x, y, default)`) instead of relying on the Kotlin default; the Swift call then resolves to the short overload. Canonical: `CheckInStatusMapper.forCheckIn`'s two-arg overload (#936, ADR-031 P5). This is caught **only** by the CI-exact iOS build (`generate-ios-screenshots.sh` / iOS CI), never `validate.sh` (Android-only, and Kotlin defaults compile fine for Android) — so build iOS locally after adding/changing any shared API consumed from Swift. (Other SKIE bridge shapes: sealed types → `onEnum(of:)` with camelCase cases, `data object` → no-payload case; `StateFlow<Long>.value` → `KotlinLong.int64Value`; keep date-library types off the public surface. A Kotlin `object`/`companion object` `const val` keeps its name **verbatim** in Swift — UPPER_SNAKE is *not* camelCased, so `GarageDoorGeometry.shared.VP` / `AppLinks.shared.PRIVACY_POLICY_URL`; a shared `val xs: List<Float>` bridges to `[KotlinFloat]`, mapped via `.map { CGFloat(truncating: $0) }`. A plain Kotlin `enum class` bridges to a Swift `enum` with **camelCase** cases (`NONE`→`.none`, `OPENING_TOO_LONG`→`.openingTooLong`), switched **exhaustively with no `default`** — unlike a `sealed` type's `onEnum(of:)` (canonical: `DoorOverlayKind`, #956). Scalar primitives **unbox**: a `fun(): Float` / scalar `const val Float`/`Long`/`Int` bridges to an unboxed Swift `Float`/`Int64`/`Int32` (wrap `CGFloat(...)` / `Int(...)` / `Double(...)`) — contrast `List<Float>` above, whose *elements* box to `KotlinFloat`. To go the **other way** — pass a Swift `Int64?` *into* a Kotlin `Long?` parameter (the reverse of `.int64Value` reading) — **construct the box**: `KotlinLong(value: $0)`, e.g. `lastChangeTimeSeconds.map { KotlinLong(value: $0) }` for a nullable. Canonical: door-geometry #952, palette #954 (`const val Long`→`Int64`), animation-spec #956 (`enum class` + `fun(): Float`), door-trajectory #959/#960 (`const val Int`→`Int32` for `ANIMATION_DURATION_SECONDS`; `KotlinLong(value:)` to build a `DoorMotionKey`'s `Long?` from Swift `Int64?`).)

  **SwiftUI `.onChange(of:)` handlers must use the closure's `newValue`, never the captured struct property.** The invoked closure can be the one registered by a *previous* body evaluation, so `{ _ in doThing(with: self.someProp) }` acts on the OLD struct copy's value — `@State` that should track a prop silently sticks. Empirical: `AnimatedDoorCanvas` (#1055) — every fresh install rendered the Home door half-open ("Closed" label, color/overlay correct, offset frozen) until relaunch, and live transitions animated one state behind. Invisible to the snapshot gallery (static-mode only); the CLI verification is the fresh-install simulator repro (uninstall → install → launch → timed screenshots). Headless sim interaction (idb taps, applesimutils permission pre-grant) + the Tailscale/HTTP-3 sim-network gotcha are documented in [`MobileGarage/distribution/appstore/LISTING.md`](MobileGarage/distribution/appstore/LISTING.md) § screenshots.

  **Non-integer Tier-1 constant hoists shift iOS snapshots by a benign sub-pixel edge.** Geometry/palette hoists were all integer-valued (exactly representable) → bit-identical iOS regen. A hoisted value *not* exactly representable in IEEE-754 (door offsets `-0.65f`/`-0.20f`/`-0.35f`) renders a **single ~1px-tall anti-aliased edge row** of difference per affected snapshot, because the shared Kotlin `Float` widens to `CGFloat` differently than iOS's old Swift `Double` literal. Inspect the diff `bbox`: a **1-D horizontal line** (`(x0, y, x1, y+1)`) is the benign float-precision signature — accept the regen (it actually *improves* parity, since Android Compose also renders offsets as `Float`); a **2-D region** is a real render change — investigate. Full exception in [`MobileGarage/docs/UI_FIDELITY_TIERS.md`](MobileGarage/docs/UI_FIDELITY_TIERS.md) § verified-no-op recipe step 4. Empirical: `DoorAnimation` hoist #956 (2 snapshots, ≤0.02% of pixels).

### iOS snapshot gallery (Prefire + swift-snapshot-testing, regenerate-don't-assert)

iOS has a browsable visual reference of every SwiftUI `#Preview` — the analog of the Android screenshot gallery — covering the door component + **all 5 screens** (Home / History / Profile / Functions / Diagnostics). Full design: [ADR-030](MobileGarage/docs/DECISIONS.md); how-to: [`MobileGarage/iosApp/SnapshotTests/README.md`](MobileGarage/iosApp/SnapshotTests/README.md). Regenerate with `./scripts/generate-ios-screenshots.sh`; browse `MobileGarage/iosApp/SnapshotTests/SCREENSHOT_GALLERY.md`. Shipped across #920 (infra) → #921/#922/#924 (screens).

- **Posture: regenerate, don't assert** (mirrors the Android flow). **Committed** = the reference PNGs (`__Snapshots__/`) + `SCREENSHOT_GALLERY.md`. **NOT committed** = `PreviewTests.generated.swift` (gitignored; the `prefire` CLI regenerates it from the `#Preview`s, run by the test target's **pre-build Run Script phase**, so Xcode builds the snapshot tests directly — `optional: true` source + declared `outputFiles` make the absent-then-generated file compile). Snapshot tests are **NOT** a gating CI check.
- **When adding/refactoring an iOS view, add a `#Preview`** so it lands in the gallery — and when CHANGING a view an existing `#Preview` already renders, regenerate in the same PR: the committed reference PNG is stale the moment the view changes. Empirical: #1229 added the door-updates picker to `SettingsContentView` without a regen; #1233 fixed it (all 31 re-recorded, exactly one PNG changed — which is also the determinism check). Screens take a live `NativeComponent`, so split each into a pure `*ContentView` (plain values + action closures) + fixture `#Preview`s — the `HomeContentView`/`HistoryContentView` pattern.
- **`#Preview` bodies are embedded verbatim** into the generated test (`@testable import GarageControl`), so a body may only reference `internal`+ symbols — never a `private` file-scope helper (inline such fixtures). `traits:` overloads are iOS 17+ (deployment target is 16) — use plain `#Preview("Name") { }`.
- **Adding `private @State` to a previewed `*ContentView` can silently break the generated test.** The pure `*ContentView`s are built via Swift's *synthesized memberwise initializer* (the `#Preview`s + the screen shell call `HomeContentView(...)`). Swift lowers that synthesized init's access level to the most restrictive stored property — so adding a `private @State var x` (for local UI state like a presented sheet) makes the whole memberwise init `private`, and the cross-file generated snapshot test then fails to compile with *"initializer is inaccessible due to 'private' protection level."* Fix: write an explicit `internal init` covering only the injected `let`s and leave the `@State` initialized inline (it's excluded from the explicit init). Canonical: `HomeContentView`'s `activeInfoSheet` sheet state (#939, ADR-031 P5 info sheets). Same root family as the `#Preview`-verbatim rule above — both bite at the generated-test compile, which `validate.sh` never sees (iOS-only).
- **Time-dependent previews inject a fixed clock** (`PreviewFixtures.now`) so snapshots don't churn against the real `Date()`. The view takes `now: Date = Date()` (live in prod); previews pass the fixed value (canonical: `HistoryContentView`). Verify determinism by re-recording and confirming a byte-identical PNG.
- **Every preview is recorded twice — light, then a `-dark` twin** (strategy 4.8; iOS dark mode had never been captured before it). The pass is `assertAppearances` in `SnapshotTests/PreviewTests.stencil`: Prefire 5.8.1's embedded default template plus that one function, handed to Prefire with `--template` by the pre-build phase (`template_file_path` in `.prefire.yml` resolves against a `test_target_path` this project does not set). The twin is the SAME view under `UITraitCollection(userInterfaceStyle: .dark)` — the runtime mechanism, so dynamic colours and assets resolve as on a phone — never a `.preferredColorScheme` on the preview. Both assertions always run: in record mode each reports its new PNG as a failure, and returning early on the light one would leave the dark one unrecorded. Every `ios:` cell in the ui-gallery manifest names its `dark:` image. When Prefire is bumped, diff the new embedded default against the stencil and carry the function forward.
- Prefire's **build-tool plugin is NOT used** — it requires disabling Xcode's package-plugin sandbox machine-wide. The prebuilt `prefire` CLI generates the file as a normal pre-build step instead. The `Doc front-matter` check excludes the generated iOS gallery + the gitignored `.derivedData-snapshots/`.
- **The regen deletes-then-re-records ALL snapshots — never read `git status` (or commit) mid-run.** `generate-ios-screenshots.sh` removes every `__Snapshots__/*.png` and re-records them in one pass, so a `git status` taken *while it runs* shows **all** snapshots as deleted (`D`). That's transient: wait for the run to finish (it prints `Recorded N reference PNG(s).`), then check — the steady state restores every PNG with only the genuinely-changed ones `M`. Committing mid-run would stage spurious deletions. (Empirical 2026-06-29: peeked mid-run, saw 21 deletions, waited, all restored; only the 4 intended Home PNGs changed.)
- **An invalid `Image(systemName:)` SF Symbol renders BLANK, not a build error** — the compiler accepts any string. So the snapshot regen is the verification: after changing any glyph, resize + Read the regenerated PNG (`sips -Z 800` first, per the image-size hook) and confirm the icon actually renders. Canonical: the device-availability pills swapped to `wifi`/`wifi.slash` (#978) as the iOS visual equivalent of Android Material `Sensors`/`SensorsOff`; verified the pill wasn't blank before committing. **Record cross-platform icon-name pairings in the consuming view's doc comment** (e.g. `DeviceCheckInPill`) since the two icon systems can't share a literal glyph.

**CI-exact iOS build trap.** When verifying an app build locally, `OVERRIDE_KOTLIN_BUILD_IDE_SUPPORTED=YES` + `-destination 'generic/platform=iOS Simulator'` fails with `cannot find type … in scope` (a `shared` type) — the cached `shared.framework` only holds the arch from the last *specific*-destination build, but `generic` needs both arm64 + x86_64 slices, and the override skips the Gradle rebuild that produces them. **For a CI-exact local build use NO override** (Gradle rebuilds the framework, slower). The override is only safe with a specific booted-sim destination (`-destination "id=<sim>"`, single arch). Hit repeatedly across #921–#924. (Unlike Android Layoutlib, iOS local regen renders for real, so the PNGs are not blank.)

**Flaky parallel-request tests.** Ktor's `MockEngine` invokes its handler **concurrently** for requests issued in parallel (`coroutineScope { async{} ; async{} }`). A test that captures requests into a plain `mutableListOf` races on `add` → intermittent `size` mismatch. Guard the shared capture with a `Mutex` (`withLock`). Fixed `KtorNetworkFeatureAllowlistDataSourceTest` this way in #923 — the flake surfaced as a failing **required** Android Unit Tests check on an unrelated iOS-only PR (#922); rerunning the check is the unblock, fixing the determinism is the cure.

### Shared decides, platform words it (ADR-035) + iOS localization

**The rule (ADR-035, adopted #1158).** The shared KMP layer states *what is true* as typed values; each platform says it *in words*. The test to apply: **does shared logic decide which variant the user sees?** If yes, the choice belongs in shared as a small enum / sealed type and the wording belongs in `strings.xml` / `Localizable.xcstrings`. If no — static text with no branching — it is a plain platform string and KMP is not involved at all. There is deliberately **no** global string enum; scope each type to its own bit of UI.

Shared decision types live in `presentation-model/` with `commonTest` coverage: `ElapsedDuration`/`SinceStatusMapper`, `DoorWarning`, `RemoteButtonDiagram` (#1160), `SnoozeRowStatus` (#1161), `DoorHeadline` + `PermissionNagLine` (#1162), `StateSpanDuration`/`TransitSpanDuration` (#1163). `ButtonOfflineAge` is in `usecase/`.

**Corollary — name the shared type after the CONCEPT, never after one platform's word for it (added #1188).** ADR-035 says shared decides and the platform words it. That only works if the shared name doesn't answer the wording question prematurely. iOS shipped an About row labelled **"Package"** — Android's term for `applicationId`; iOS has a *bundle identifier* and every Apple surface calls it the **Bundle ID**. It got there by mirroring the Android screen row-for-row, and because both values are `com.chriscartland.garage` nothing *looked* wrong. The fix is `AppBuildFact.STORE_IDENTIFIER` (in `presentation-model/`), deliberately using neither vocabulary: a case called `PACKAGE` tells an iOS implementer the question is settled, when the whole point is that it isn't. Each case's KDoc records the native API **and the correct user-facing label on both platforms**, so the answer is in front of whoever adds the next one. `AppBuildFactTest` enforces the naming rule (no `PACKAGE`/`BUNDLE`/`CFBUNDLE`/`VERSION_CODE`/`MARKETING` in a case name) with a positive control so a typo in the word list can't make it vacuous. **Terminology pairs worth knowing:** Android *package name* = iOS *Bundle ID*; Android *version code* = iOS *build number* (`CFBundleVersion`, a dotted **string**, not a Long); Android *version name* = iOS *marketing version* (`CFBundleShortVersionString`).

**Verify cross-platform exhaustiveness empirically, with a probe.** A shared Kotlin `enum` consumed by both platforms is only a parity guarantee if BOTH compilers actually enforce it. Don't assume — add a throwaway case, confirm Android fails (`'when' expression must be exhaustive`) AND iOS fails (`switch must be exhaustive`), then delete it. Done for `AppBuildFact` (#1188); both fired. The iOS half needs the **CI-exact** build (no `OVERRIDE_KOTLIN_BUILD_IDE_SUPPORTED`, `-destination 'generic/platform=iOS Simulator'`) — `validate.sh` is Android-only and would report green. Note SKIE bridges a Kotlin enum as a Swift enum conforming to `CaseIterable`, so iteration is **`allCases`**, not `.entries`. **A `default:` arm turns that guarantee off, so it is fenced (strategy 4.2):** `scripts/check-swift-default-arms.sh` (validate-ios.sh step 3 + ios-ci.yml) refuses `default:` in `iosApp/Features` switches, with a burn-down list at `MobileGarage/ios-swift-default-exemptions.txt` that is empty since the three arms it found were removed (the two diagram-colour switches in `HomeScreen.swift`, the offline-age source in `HomeViewModelWrapper.swift` — all three were already exhaustive, so the arms were dead and their removal is compile-verified). `@unknown default:` is allowed (it keeps the known cases exhaustive). A switch over a genuinely open type earns an exemption entry with a reason, not a `default:` in the clear; like the localizable-text fence it is a "do not spread" fence, since shell cannot tell a shared enum from an `Int`.

**Non-violations — never "fix" these into shared strings:** FCM topic names (`door_open-`, `door_open_v2-`), `AppLoggerKeys`, JSON `@SerialName` keys, Ktor paths, Room table/column names, DataStore keys, `SnoozeDurationServerOption`'s `"0h".."12h"`, Kermit log bodies, `require` messages, and preview fixtures. Those are protocol or diagnostics, not user-visible copy.

**A refactor of this kind should produce ZERO snapshot diffs.** Every one of #1160–#1163 did. A changed PNG means behavior moved, not just representation — stop and find out why.

**iOS specifics — see [`MobileGarage/docs/IOS_LOCALIZATION.md`](MobileGarage/docs/IOS_LOCALIZATION.md) before touching iOS strings.** The load-bearing points:

- **SwiftUI extracts a string only where it can see a `LocalizedStringResource`/`LocalizedStringKey`.** A literal that has been flattened to a `String` before reaching `Text` is **permanently unlocalizable, silently** — no warning, and the app looks perfect. Prefer `LocalizedStringResource` (iOS 16+, the deployment target) for any display text: wrapper `@Published` properties, view parameters, model computed properties.
- **`Text(cond ? stringVar : "literal")` kills the literal.** Type unification makes the whole ternary a `String`. Write `if`/`else` with two `Text`s.
- **Copy vs data is a real distinction** — `Core/DisplayText.swift`'s `.copy(LocalizedStringResource)` / `.data(String)`. User names, email addresses, version strings, and already-locale-formatted dates must render `Text(verbatim:)`; translating them is meaningless, and a value colliding with a catalog key would be silently rewritten. Do **not** make such a type `ExpressibleByStringLiteral` — literals would arrive as plain `String` through `init(stringLiteral:)` and never be extracted, which is the exact bug, hidden behind tidier call sites.
- **Verify with the catalog, never by eye — and run the sync IN THE SAME PR that adds iOS strings.** `./scripts/sync-ios-string-catalog.sh` then check the key is in `Localizable.xcstrings`. Nothing gates catalog freshness at PR time (the sync is manual), so a PR that adds `LocalizedStringResource` strings without running it merges green while the catalog silently misses the keys. Empirical: #1229 added the five door-updates picker strings; a health audit caught the gap a day later (#1232, 175→180 keys). A `validate-ios.sh` fence (fresh extraction diffed against the committed catalog) is the structural fix, not yet built. `xcodebuild` alone does **not** populate the catalog (that is an Xcode.app behavior), and `SWIFT_EMIT_LOC_STRINGS` defaults to `NO` in XcodeGen projects — without it nothing is extracted and the catalog sits empty looking installed and correct.
- **`scripts/check-ios-localizable-text.sh`** (validate-ios.sh step 2 + ios-ci.yml) fences the pattern from spreading, with a burn-down list at `MobileGarage/ios-localizable-text-exemptions.txt`. **It cannot tell `String` from `LocalizedStringResource`** — shell has no types — so it is a "do not spread" fence, not a per-file verdict, and the list does **not** empty out as files are fixed. `Text(verbatim:)` is the never-flagged escape hatch.
- **`git grep -E` uses POSIX ERE, where `\b` is NOT a word boundary.** A pattern containing it matches *nothing* and the check passes vacuously — same family as the Konsist `file.name` trap. Use `(^|[^A-Za-z0-9_.])`, and give any new grep-based check a scope-sanity guard that fails when the broad form matches zero files.
- **`Localizable.xcstrings` conflicts on every parallel PR that adds strings.** Regenerate, don't hand-merge: `git checkout --ours` it, finish the rebase, re-run the sync (it only ever adds), amend. Recipe in the doc.

### The settle window (arriving is not the same event as failing)

**Every screen gets five seconds to look current before the app is allowed to say anything is wrong.** `AppSettleWindow` (`:usecase`, ADR-015 manager, `SETTLE_WINDOW_MILLIS = 5_000`) opens a grace period each time the app becomes visible; `DataFreshness` (`presentation-model`) turns that plus what is known about the data into one of three verdicts, and every platform renders the same three.

- `FRESH` — normal.
- `SETTLING` — not confirmed current, but the app only just arrived. **Door grey and dim; not one word changed.**
- `STALE` — the doubt outlived the window. **Same picture, now with words.**

**Indicators only ACCUMULATE along that sequence** — a state never gets more colourful as the news gets worse. Two predicates carry it: `isMuted` (SETTLING + STALE, the greyed door) and `isSpoken` (STALE only, the single gate on every *worded* freshness indicator — the stale banner, the server-unreachable bar, and the Retry hanging off them). The sub-rule for colour: **colour that ALARMS is gated on `isSpoken`; colour that merely withholds confidence is gated on `isMuted`.** That is why the check-in pill keeps its label ("23 min ago") throughout and only its red waits.

**The bug it fixes:** a warm start on a door whose check-in had aged past the 11-minute threshold went straight to the alarm presentation — banner plus Retry — for the second it took the return fetch to land. Every launch showed an error that was gone before the user could act on it, which teaches people to ignore the banner for the one time it is real.

Load-bearing details, each of which cost something to get right:

- **Five seconds of SCREEN TIME, counted — not five seconds of wall clock, timed.** This is the difference between a grace period and a silencer. The first implementation restarted a `delay(5_000)` on every return, so it only closed after five *uninterrupted* visible seconds — and nothing guarantees the app gets five uninterrupted seconds. On the watch `onVisible`/`onHidden` are `ON_START`/`ON_STOP`, so a user glancing for three seconds at a time (the normal way people use a watch) restarted the countdown on every glance and would **never** be told the garage was unreachable; on iOS a notification banner, Control Center or an incoming call all report `.inactive` and each dismissal bought another five seconds of silence. That turned "delay the warning" into "suppress it indefinitely" — the one thing the feature promised it could not do. The countdown now accumulates: leaving PAUSES it, returning RESUMES it, and only a return arriving after the window has already closed resets it to a fresh five seconds (which is exactly the warm start the grace is for). Scar test: `AppSettleWindowTest.screenTimeAccumulatesAcrossGlancesSoShortLooksStillReachStale`, verified to fail against the old design.
- **Keyed on VISIBILITY, not on a fetch.** One return may involve a cache read, a token refresh and a fetch; the user experiences one arrival and should get one grace period. `AppSettleWindow` collects `AppVisibilityState.visibility` with `collectLatest`, so the epoch (not the boolean) is what reacts to a return — a fast background/foreground round trip conflates to the same boolean and would otherwise never reopen the window. Scar test: `aReturnThatConflatesWithItsDepartureStillReopensTheWindow`.
- **`isSettling` starts `true`, and hiding is NOT an answer.** The platform's first `setVisible` lands after the first composition, so seeding `false` would let one frame of the full alarm through — the exact flash being removed. The collector therefore ignores non-visible values rather than closing the window on the starting `Visibility(false, 0)`, and that same early return is what makes a departure a pause rather than a rewind.
- **`AppSettleWindow` must be a singleton, and it must be STARTED.** It owns a `MutableStateFlow` *and* the collector job that drives it. Uncached, `AppStartup` starts one instance while the ViewModel collects a different, never-started one; never started, the flag sits at its seed `true`. Either way every worded freshness indicator is suppressed for the life of the process, silently. Pinned by an `assertSame` in all three component tests plus `AppStartupTest.onActivityCreated_startsTheSettleWindow` — the action-list assertion alone was not enough, because it passes if `start()` is deleted and only `actions.add` is left.
- **The dim lands on the door ART only, never on the text.** It first wrapped the whole card body, which dimmed the door's own warning chip to 55% — and STALE is indefinite, so the single most important sentence on the card was the one the feature permanently made hardest to read.
- **iOS greys the door by COLOUR, not with `.saturation(0)`.** The SwiftUI filter measured only ~70% desaturated in a recorded snapshot (a door pixel reading `spread=117` fresh came back at 35, not 0), which would have made "grey" mean something visibly different on iOS. `DoorPalette.desaturated` routes through the shared `FreshnessTint.luma` (Rec. 709) instead, so all three apps drain by exactly the same amount and the snapshot measures `spread=0`. The dim half stays a plain `.opacity`.
- **An empty cache escalates its HEADLINE, and that rule is shared.** `StatusHeadline` (`presentation-model`) is `Door(DoorHeadline) | Connecting | NoSignal`: with no door event, `Connecting…` becomes `No signal` once `isSpoken`. It exists because `DoorHeadline` cannot absorb it — an exhaustiveness test binds its six cases 1:1 to the nine `DoorPosition`s, and "we have heard nothing" is not a door position. Before it, Android and iOS said "Connecting…" **forever** on an empty cache and raised no banner either (`HomeAlertMapper` has arms for a stale check-in and a failed fetch, none for *never heard anything*), so the settle window's "then show more indicators" half simply did not happen on the phone; only Wear escalated, with its own local rule. **A reading we HAVE keeps being named even when spoken** — muted card, banner shown, headline still saying what the door was last known to be doing, because replacing a known position with "No signal" discards the last thing we know exactly when it matters most. Pinned by `aKnownDoorIsStillNamedWhenTheVerdictIsSpoken`.
- **Wear's bar for "not current" is `hasData` + `isFetchError`.** The poll loop's result is no longer discarded: a watch that succeeded once and failed every poll since kept `hasData` true for the life of the process, so the dial stayed fully saturated and confident over hours of failures — asserting a six-hour-old reading as current. The third input, `isCheckInStale`, is still absent for want of a clock on the watch (`CheckInStatusMapper.forCheckIn` needs a `now`), which is a known gap with a known fix rather than a design boundary. Wear's one worded escalation is the headline going `Connecting…` → `No signal`; the round mask has no room for a banner.
- **The `connecting` / `no_signal` and `HomeContentSettling` / `HomeContentSettledStale` fixture PAIRS are the design.** Review them together: same picture, a banner in exactly one. A regression that makes the muted look appear or disappear *between* the two is the thing to catch.

**Wear sign-in, same rule applied to identity.** `RelayFallbackAuthBridge` used to `emit(null)` before it had asked the phone anything; `FirebaseAuthRepository` maps null to `Unauthenticated` and the hero screen answers that with a Sign in button — so the watch offered sign-in on every launch, over an account the next emission was about to find. It now stays silent (leaving `AuthState.Unknown`, which the screen already words as "Checking sign-in") until the relay answers, bounded by `DEFAULT_UNRESOLVED_GRACE_MILLIS`, which *is* `SETTLE_WINDOW_MILLIS`. The grace emission races the request rather than cancelling it, so a late answer still signs the watch in: the bound can only offer a button early, never lose an account.

**That race is joined, not just cancelled — `grace.cancelAndJoin()`, never `grace.cancel()`.** `cancel()` is asynchronous and `send` on that channel can take a non-suspending fast path, so a grace coroutine already resumed from its delay could still emit `null` *after* the real answer. `applicationScope` is `Dispatchers.IO`, genuinely multi-threaded, so the two really do race, and that ordering puts a Sign in button over a signed-in account until the next poll 15 s later — the exact bug the rewrite removed. Deliberately untested: `runTest`'s virtual clock serializes the two coroutines, so a test here would pass either way and read as coverage it isn't.

### One memory, every surface (what one learns, all show)

**The expectation (maintainer, 2026-10-03):** opening the app brings its widgets up to date, and anything the running app learns reaches every surface — "like they all observe the same memory". Two mechanisms make it true, and both are needed.

- **The memory is the door cache, and every learner writes to it.** A push, the app's fetch, a widget's or tile's or complication's own refresh all land in the same place (Room on the phone, the persisted snapshot on the watch), and every surface derives its verdict from it through the same mappers. Nothing may keep a second copy of the door.
- **`SystemSurfaceRefresher` (`:usecase`) tells the system-drawn surfaces when that memory moved.** It takes a list of `StateFlow`s and asks for a redraw when any of them changes after start: the **door event**, the app's **staleness verdict** where it keeps one (the phone's `CheckInStalenessManager` — a change the clock produces with no event behind it), and the app's **visibility**, on both edges. Arriving is the stated expectation; **leaving is the one that is seen**, because the launcher or the watch face is what replaces the app on screen. Each flow skips its own starting value; changes that land during a refresh collapse into one more. It cannot loop: a re-fetch that lands an equal event does not emit, visibility moves only when a person does, and staleness flips once per crossing.
- **On a phone, arriving is also the only thing that asks.** Android ships `DoorUpdateStrategyId.PUSH`, which fetches nothing on a warm open, so the widget's own refresh is the request — and what it lands in the cache is what the screen then shows. With no widget placed, `updateAll` no-ops and nothing is fetched.
- **A Glance widget must OBSERVE inside its session; a repaint request alone is not enough.** The library says so itself: "`update` and `updateAll` do not restart `provideGlance` if it is already running", so "observe your sources of data within the composition". A session lives about 45 seconds. Until 2026-10-03 `GarageDoorWidget` read the door once and refreshed once per session, so a second change inside it was dropped — and two changes a few seconds apart is what a door does (Opening, then Open): the home screen could say "Opening" for the half hour until the launcher next asked. `GarageDoorWidgetSession` now collects `WidgetGlanceStatus.observe()` (Room's flow, the refresh outcome, and a repaint counter). Scar tests: `WidgetGlanceStatusTest.aSecondChangeInsideOneSessionReachesTheWidget`, `GarageDoorWidgetSessionTest`.
- **So a phone repaint is two steps, and both are required.** `WidgetRepaintRequests.request()` numbers the request so a session that is ALIVE judges its verdict again against the present (the only way a change made by time passing gets in); `updateAll` starts a session where there is none. The counter is a `@Singleton` with an `assertSame` in `ComponentGraphTest` — two instances and the session listens to the one nobody increments.
- **`merge().conflate()` does not conflate.** The merge operator hands its capacity to `produce` and drops the overflow policy, leaving a rendezvous channel that delivers every queued item (probed 2026-10-03; `changesThatLandDuringARefreshCollapseIntoOneMore` is the test that caught it). Collapse a burst with an explicit `Channel(CONFLATED)`, as the refresher does.
- **The Glance unit-test node tree can lag a recomposition.** `runGlanceAppWidgetUnitTest` re-copies its tree only when the recomposer's state flow emits `Idle` again, and a recomposition that completes inside one scheduler pass never shows it anything else. Assert on what the composable was handed (`GarageDoorWidgetSessionTest` records it) rather than on `onNode` after a state change.
- **"Could not reach the server" is one count per process: `DoorRepository.currentDoorFetchFailures` (consecutive failures; `> 0` = the last attempt failed).** It was five private copies (the watch screen, the watch's tile and complication, the phone widget per render, the Siri intent per ask), so the dial could grey over a failed poll while the tile drawn a second later presented the same door as confirmed. `fetchCurrentDoorEvent()` records its outcome for every caller (one more failure, or back to zero) — through a wrapper, not a write per branch, because the request has three ways to fail and an outcome recorded per branch is one some future branch forgets — and `insertDoorEvent()` resets it to zero, since a reading the server pushed is as confirmed as a reading gets. Readers: `WidgetGlanceStatus`, `WearGlanceStatus`, `WearHomeViewModel` (an ADR-022 pass-through via `ObserveDoorEventsUseCase.currentFetchFailures()`), `IntentGlanceStatus`. **Never give a surface its own copy again.** It is deliberately NOT one of the refresher's inputs: every path that changes it while no surface is watching is already covered by a door event or a visibility edge, and keying a redraw on a fetch outcome is how a flaky network becomes a redraw loop (each redraw fetches).
- **The Home screens say "unhealthy", never "one fetch failed" (maintainer's rule, 2026-10-04).** A single failed fetch is not announced. `DoorDataHealthManager` (`:usecase`, ADR-015, started by `AppStartup`, singleton on Android and iOS) turns the repository's consecutive-failure count into one verdict, `isDoorDataUnhealthy`: true at **3 failures in a row** (`FAILURES_TO_BE_UNHEALTHY`) or once the first failure of the current run is **60 s old** with nothing having succeeded (`RECOVERY_WINDOW_SECONDS`); false the moment a fetch succeeds or a push lands. The window counts from the FIRST failure of the run, not the latest — otherwise a poll failing every 30 s would push the verdict back forever. Its timer is one `delay` that runs only while a run is open and short of the window, cancelled by any change in the count; there is no periodic tick. `DefaultHomeViewModel` feeds the verdict into the shared `isFetchError` input (so the door is muted by the same fact) and into `HomeDoorState.isServerUnreachable`, which `HomeAlertMapper` turns into `HomeAlert.ServerUnreachable` once `isSpoken`. Both phones draw it as a ONE-LINE bar ("Unable to reach the server" + Retry), not a banner card, because it qualifies a reading that stays on screen. It replaced `HomeAlert.FetchError(truncatedException)`, which nothing could ever trigger and which would have printed a raw exception if anything had. The manager is deliberately not a fetcher: on iOS the poll keeps trying inside the window; Android ships push-only, so after one failed warm-open refresh nothing retries and the bar appears a minute later until Retry, a pull-to-refresh or a push gets through.
- **Glances still mute on ONE failure, deliberately.** The widget, tile and complication read `currentDoorFetchFailures > 0`, not the health verdict: a glance is asked once and read once, so "the refresh you just triggered failed" is the honest thing to show there, and there is no later moment for a window to close in front of the reader.
- **Known gaps, deliberately left.** The phone and the watch do not share a memory across devices. The watch screen still mutes on one failed poll (it is a glance-length screen with no room for a bar). iOS has no widget yet (strategy 3.1).

### A glance shows DURATION IN STATE, rendered by the platform (0.9.1)

The Wear tile and complication used to print how long ago the garage last
checked in. Wrong twice over, and caught in use by the maintainer:

- **It described our plumbing, not the door.** "Open for 8 min" is a fact about
  the garage; "checked 8 min ago" is a fact about our network calls.
- **It went out of date in the display.** These surfaces redraw on the system's
  schedule — up to ten minutes for a complication — so a duration computed at
  build time drifts silently. "8m" read eighteen minutes later is a confident
  wrong statement about exactly what the reader is judging. The same failure
  the settle window exists to prevent, reintroduced by the fix for it.

**Rule: a glance surface must never print a number it cannot keep current.**
Neither surface formats a duration now; both hand out the INSTANT the door
changed and let the renderer count — complication via
`TimeDifferenceComplicationText` + `CountUpTimeReference`, tile via
`DynamicInstant.platformTimeWithSecondsPrecision()`. The tile picks its unit by
dynamic condition so it crosses the hour boundary by itself.

- **Worded units, not abbreviations, and never a plural that can render 1.**
  A watch face draws complication text in ITS style, and many capitalise — so
  `3h` becomes `3H` and "3H CLOSED" reads as a code, not a measurement
  (maintainer report, 0.9.2). Use `TimeDifferenceStyle.SHORT_WORDS_SINGLE_UNIT`
  for short text (the platform words it and falls back to the compact form
  only when seven characters will not hold the words) and `WORDS_SINGLE_UNIT`
  where there is room. The tile's dynamic string CANNOT branch on grammatical
  number the way a plurals resource can, so its unit boundaries start each
  worded unit at TWO — minutes to 119, hours to 47, then days — and "min" is
  kept because it is number-agnostic. Otherwise it renders "1 days".
- **`Liveness` is TWO states, deliberately** (`:presentation-model`). It answers
  "does the watch still match the server", and a rarely-redrawn surface has no
  business quoting a figure about its own currency. `LIVE` = garage reported
  within the staleness threshold AND the last fetch succeeded.
- **A reading we cannot vouch for gets NO duration** — not one with a warning.
  A duration asserts the door has been that way CONTINUOUSLY, and a door we
  have lost contact with may have moved twice since. The liveness word replaces
  it.
- **Dynamic values need a width constraint, and anything wider is TRUNCATED.**
  `"88 days"` rendered a two-year-old door as `"778 d…"`. Reachable in
  production: liveness is about the CHECK-IN, not the door, so a door can sit
  closed for years while the garage reports in every minute.
- **A fixture for a dynamic duration must anchor RELATIVE TO NOW.** The
  renderer measures against the device clock, so a fixed epoch renders the
  distance from that epoch to today. This is also why `tile_open`/`tile_closed`
  churn by a minute between regens — that churn is the evidence the duration is
  live.

### The phone's home-screen widget (an instant, not a duration)

The door on the phone's home screen — `GarageDoorWidget` (Glance), the FOURTH
surface driven by one shared `GlanceStatus` after the door screen, the Wear tile
and the complication. It contributes no verdict; it words and draws one.

- **READ-ONLY, and the argument is stronger than the tile's.** Tapping opens the
  app. The app's own button is a two-tap confirm and the watch's is a
  press-and-HOLD; a widget tap is a SINGLE tap on a surface that gets swiped
  across, pocketed, and handed to other people, with nowhere to put a confirm
  gesture. Arming the door there would swap the strongest guard in the app for
  the weakest gesture the platform offers. Asserted THREE ways, because each is
  blind to the others: `GarageDoorWidgetSafetyTest` does constructor/field
  reflection (with `DefaultHomeViewModel` as the positive control), reads the
  MANIFEST to assert the receiver answers `APPWIDGET_UPDATE` and nothing else (a
  custom action is how a widget grows a button with no Kotlin dependency
  changing), and `GarageDoorWidgetBodyTest` asserts the built composition's only
  click action starts `MainActivity`.
- **It shows an INSTANT ("since 3:42 PM"), never a duration.** `GlanceStatus`
  says a surface that cannot self-update a duration must show no number rather
  than a frozen one — and a widget cannot: its only self-updating text primitive
  is the `RemoteViews` `Chronometer`, whose format is a stopwatch (`74:13:52`),
  the exact shape rejected on the watch when `3h` came out as `3H`. Its update
  floor is also 30 minutes (the platform clamps anything smaller), so a computed
  duration is the "8 min" bug in a worse form. **An absolute instant beats the
  fallback rather than settling for it**: a statement about a past moment cannot
  be made wrong by any update schedule, needs no renderer support, and still
  answers the question. Maintainer's call, 2026-09-27.
- **A cold process nearly rendered "No signal" over a populated database.**
  `DoorRepository.currentDoorEvent` is a `MutableStateFlow` **seeded null**,
  filled by a collector in the repository's `init` — and a widget is rendered
  precisely when the app is not running. `WidgetGlanceStatus` therefore collects
  Room's own flow with `first()`, whose first emission IS the stored value. This
  is the hazard Wear needed an explicit hydration latch for; the phone needs none
  because Room's flow is already the answer. **Do not "simplify" it to
  `observeDoorEvents.current().value`.** Scar test:
  `aDoorAlreadyOnDiskIsReadWithoutTheNetwork`.
- **Every door word is the Home screen's own `home_door_state_*` resource.** The
  widget and the app describe the same reading from the same verdict, so a second
  set of labels is how they start disagreeing; the `home_` prefix is load-bearing
  rather than untidy. `theDoorWordsAreTheAppsOwnStringsAndNotACopy` reads the
  source and fails on any `widget_door_state_*`, with its own positive control so
  the regex cannot go blind. The clock formatting reuses the Home screen's
  `HomeStatusFormatter`, so an older event picks up the same "Apr 28, 9:47 PM"
  qualifier instead of a second convention. (That formatter is named after one
  screen while serving two, which the ADR-035 naming corollary would normally
  flag — but `DECISIONS.md` already lists it in a PLANNED relocation to
  `presentation-model`, so renaming now would front-run a written plan. Leave it.)
- **Colours are inherited; the muting is NOT yet the shared rule — a known
  defect.** `GarageWidgetColors` reads `doorStatusLightScheme` /
  `doorStatusDarkScheme` with `doorColorSet(isStale = isMuted)`, which is the
  phone card's PARTIAL `_STALE_` palette and nothing else: no `FreshnessTint`
  luma drain, no `MUTED_ALPHA`. So a stale open door on the widget stays
  brick-red (`OPEN_STALE_LIGHT` `#9A655C`) where the tile and the Home card go
  grey. The tile's own KDoc (`GarageTilePresentation.kt`) explains why that
  mechanism is the wrong one — mixing the two "would grey the door twice, by
  different amounts". An earlier version of this bullet claimed the widget
  "greys by exactly the rule every other surface does"; it did not, and the
  2026-09-28 cross-surface audit caught it. Fix + test are item 1.2 of
  `docs/CROSS_SURFACE_UX_STRATEGY.md`. Dark mode IS handled correctly: Glance's
  `ColorProvider(day, night)`, resolved by the host.
- **The drawing IS tested, and that needed a deliberate split.** Glance is not
  Compose, so the screenshot gallery cannot render it and Layoutlib has no widget
  host — the layout would have been the one part of this surface nothing verified,
  the same gap that let the Wear tile ship a blank coloured block.
  `runGlanceAppWidgetUnitTest` runs on the JVM but needs Robolectric if the
  composable touches a `Context` (Robolectric is not in this project), so
  `GarageDoorWidgetBody` takes a resolved `GarageWidgetText` and the one
  Context-dependent step lives in `GarageDoorWidgetContent` above it. These are
  COMPOSITION assertions, never visual ones: they prove which elements exist and
  what they carry, not how they look.
- **Two Glance APIs are easy to get wrong, both fixed by reading the sources.**
  The day/night `ColorProvider(day, night)` is in `androidx.glance.color`, not
  `androidx.glance.unit` (which holds the single-colour one and the returned
  TYPE, so the factory needs an import alias); the reified
  `actionStartActivity<T>()` and `hasStartActivityClickAction<T>()` are in
  `androidx.glance.action` / `androidx.glance.testing.unit`, while the
  same-named `Intent` overloads live in the `appwidget` packages and produce
  "No type arguments expected".
- **The click action sits on the CONTAINER, not on a `Text`.** The whole card is
  the tap target, so a test must find the node carrying the action rather than
  look for it on a line of text — a first attempt asserted on the headline and
  failed with the Text node's modifier printed empty.

### The Android widget (two sizes, one verdict)

The phone's only glance surface — `GarageDoorWidget` (Glance), reading the
same `GlanceStatus` the tile and complication do, through `WidgetGlanceStatus`.

- **`SizeMode.Responsive` with exactly two sizes** (`GarageWidgetLayout.SIZES`:
  2×1 and 4×1, Android's 70 dp × n − 30 dp cell arithmetic). The provider had
  declared the widget resizable from the start, but with `SizeMode.Single`
  every size got the 2×1 layout. Which arrangement a size gets is
  `GarageWidgetLayout.forSize`, a pure decision pinned on the JVM
  (`GarageWidgetLayoutTest`); the drawing reads `LocalSize` and only asks. Two
  cells stack the lines, four put the since-line beside the headline. The
  spoken description and the tap target stay on the container either way
  (`GarageDoorWidgetBodyTest` asserts the arrangement by test tag, per size).
- **The picker shows the real widget, never a drawing of it.**
  `GarageDoorWidget.providePreview` renders `GarageWidgetPreview.status` (a
  closed door, confirmed, closed three hours) through the same composable and
  `GarageWidgetPreview.publish` hands it to the launcher at process start
  (Android 15+, `setWidgetPreviews`; called at start because the picker is
  consulted before any widget exists). Older launchers read
  `android:previewImage`, which is the emulator CAPTURE of that same reading —
  `scripts/generate-widget-screenshots.sh` copies `widget-closed_4x1-light.png`
  into `drawable-nodpi/garage_door_widget_preview.png`. Regenerate it with the
  gallery; never hand-edit it.
- **Captured on an emulator, like the tile.** Glance is neither Compose nor
  Layoutlib, so nothing but a device can show it drawn. The debug
  `WidgetStagesActivity` composes the widget to RemoteViews with
  `GlanceRemoteViews.compose` at a launcher-sized cell for each size class
  (the declared sizes are Glance's BREAKPOINTS, the minimum each class needs;
  a launcher lays the chosen composition out in its real cell, and rendering
  at the bare breakpoint clips the headline), inflates the result, and copies
  exactly that frame off the rendered window (`PixelCopy`, which keeps the
  outline-clipped corner radius a software canvas would drop), so each capture
  is what a launcher shows there;
  the script (AVD
  `widget_capture`, Pixel 7 profile, API 34 Google APIs image, clock pinned to
  10:10) captures every stage in BOTH themes via `cmd uimode night`, writes
  `MobileGarage/screenshots/store/widget/` + its README, and the gallery rows
  read from there. Review the stages as PAIRS: `closed_2x1` vs `closed_4x1`
  (same words, two rows vs one), `open_4x1` vs `stale_4x1` (same door, one
  muted).

### The Wear complication (no pixels of our own)

The door on the watch face — `GarageDoorComplicationService`, reading the same
`GlanceStatus` the tile does through the shared `WearGlanceStatus`.

- **A complication CANNOT be muted, and that inverts the rule.** The watch face
  owns these pixels and picks the colours, so `DataFreshness.isMuted` — the
  grey-and-dim treatment every other surface leans on — has nowhere to land.
  Doubt lives in the words or nowhere. Hence (0.9.1+): **confirmed → the door
  leads (`Open`, title = a face-counted running duration such as `2 mins`);
  not vouched for → the word `Stale` leads and the door drops to the title.**
  No age is printed anywhere — 0.9.1 removed it, see § "A glance shows
  DURATION IN STATE". This does not violate
  `aKnownDoorIsStillNamedWhenTheVerdictIsSpoken` — the door is still in the
  title — but **many faces render `text` alone**, and there `Open` would be an
  unqualified claim about a reading we cannot confirm.
- **SUPPORTED_TYPES is deliberately only `SHORT_TEXT,LONG_TEXT`.** Icon-only
  and ranged-value slots have nowhere to state the age, so a door glyph there
  looks identical whether we heard a minute ago or last week. Declining them is
  the honest answer; `onlyTypesThatCanStateAnAgeAreAdvertised` reads the
  manifest and pins it.
- **Seven characters is a hard budget** (`ShortTextComplicationData.MAX_TEXT_LENGTH`),
  enforced by `GarageComplicationLengthTest` against the REAL `strings.xml`.
  The running duration is rendered by the face (`TimeDifferenceComplicationText`
  in `SHORT_WORDS_SINGLE_UNIT` style, which falls back to the compact form when
  the words will not fit), so no day cap is needed on our side. Overflow of our
  own words falls back to `Stale`. The complication has its OWN
  vocabulary — "Sensor conflict" does not fit, and a deliberate short word beats
  an ellipsised one.
- **It waits for the network; the tile does not.** A tile render is
  user-initiated, so it answers from cache and corrects itself. Nobody waits on
  a complication, and a cache nothing refreshes would present a remembered door
  as current forever — so
  the service spends a bounded 8s of the platform's ~20s budget asking for
  something current, then presents what it has either way.
  `UPDATE_PERIOD_SECONDS = 600` is chosen to sit UNDER
  `CheckInStatusMapper.STALE_THRESHOLD_SECONDS` (660), so a healthy garage never
  reads stale merely because we did not ask in time.
- **Read-only, more firmly than the tile.** It sits on the watch face, the
  surface a sleeve meets all day, and a complication tap is a single tap — the
  press-and-hold guard could not be expressed even if wanted.
- **`WearGlanceStatus` holds what both surfaces share; per-surface memory stays
  on the surface.** Whether the last fetch failed is process-wide — it is the
  repository's `currentDoorFetchFailures`, which the watch's SCREEN reads and
  writes too (see § "One memory, every surface"), not a field here. The
  tile's "what did I last draw" does NOT: shared, the two surfaces would clobber
  each other and whichever refreshed second would conclude nothing had changed.
- **The drawing is deliberately NOT screenshot-tested.** Unlike the tile, where
  we own the layout and an emulator render caught a blank one, a complication's
  appearance belongs entirely to the watch face — there is nothing of ours to
  capture, and a reference image would pin one face's opinion. What IS checked
  on the emulator is that the system registered the provider
  (`adb shell cmd package query-services -a android.support.wearable.complications.ACTION_COMPLICATION_UPDATE_REQUEST`),
  since a manifest typo would otherwise keep it silently out of the picker.

### The Wear tile (a glance is not a screen)

The door is a **tile** — swipe right from the watch face —
`GarageDoorTileService`, backed by the shared `GlanceStatus` verdict.

- **READ-ONLY, and do not "improve" this.** Tapping opens the app; there is no
  route from the tile to the garage button, asserted by
  `GarageDoorTileSafetyTest` (with a positive control run against
  `WearHomeViewModel`, which DOES hold the button, so the check cannot pass
  vacuously). The reason is the reason the app's own button is a press-and-HOLD:
  a tile lives in a carousel the user swipes *through*, making it the easiest
  surface in the system to touch by accident, and a tile cannot express a
  continuous hold — so arming the door there would swap the strongest guard in
  the app for the weakest gesture available to it. The maintainer chose
  read-only explicitly when this shipped.
- **A tile cannot promise freshness, only honesty.** The SYSTEM renders it and
  decides when to re-render: `setFreshnessIntervalMillis` is a *request*,
  throttled to at most once a minute, inexact, counted in ELAPSED rather than
  wall-clock time. So every render states how old the reading is and mutes the
  door once it stops being trustworthy. The age line is the whole reliability
  claim, not decoration.
- **Answer first, refresh second — and gate the re-render on a real CHANGE.**
  `onTileRequest` never waits on the network (the watch's path is the slowest
  in the system); it renders the hydrated cache, then refreshes and asks for a
  re-render only if the door actually moved. Every render fires a refresh, so
  an unconditional "changed" would loop render → refresh → render forever.
  `WearTilePresenterTest.theReRenderRequestTerminatesInsteadOfLooping` walks the
  sequence. A failed refresh deliberately does NOT request a re-render (a watch
  out of range must not redraw its tile on every failure) but the next render is
  honest about it.
- **`GlanceStatusMapper` pins `isSettling` false: a glance never settles.** The
  settle window is for a screen that is ARRIVING and about to hear back within
  seconds. A tile is asked once, and what it returns is what gets read and
  swiped away from — withholding the words there gives a grey door with no
  explanation at the one moment somebody looked. Pinned by
  `aGlanceNeverSaysConnecting`.
- **The type is `GlanceStatus`, not `TileStatus`** (ADR-035's naming corollary):
  a complication and an iOS widget ask the same question, and the platform's own
  word would settle it prematurely for them.
- **Tiles are ProtoLayout, NOT Compose** — a separate rendering stack that
  cannot see the app's Composables, needs a `Context` to build a layout and a
  renderer to inflate one. So everything that could be wrong is kept out of it:
  the verdict in `:presentation-model`, the render/refresh decisions in
  `WearTilePresenter`, the words and colours in `GarageTileWords` /
  `GarageTileColors` — all JVM-tested. Only the drawing needs a device, which is
  what `TileStagesActivity` + `scripts/generate-wear-screenshots.sh` cover (no
  `@Preview` can show a tile and no JVM test can see one).
- **`androidx.wear.tiles` and `androidx.wear.protolayout` are pinned as a
  PAIR.** Tiles 1.6.2 declares protolayout 1.4.2, but AndroidX POMs list
  dependencies at runtime scope, so protolayout must be declared explicitly to
  reach the compile classpath. Bump both together.
- **No tile-picker preview image** (the picker falls back to the app icon). A
  `PREVIEW` drawable is a hand-drawn duplicate of the tile that drifts the first
  time either changes; the honest version is generated from the emulator render.

### What the watch remembers (and why a cache needed a clock)

The Wear app persists exactly one thing: **the last door event it could put a
date on** — one `preferences_pb` entry, written through on arrival and read
back at startup (`PersistedLocalDoorDataSource`). It deliberately persisted
nothing before, which was right while the only reader was a screen the user
had just opened, and stops being right the moment something renders the door
while the app is **not running** — a tile, a complication — because the system
asks in a process that may exist only to answer, and "I don't know yet" is the
wrong answer to give a glance.

**Persistence and the staleness rule are ONE change.** A cached position with
nothing to judge its age by is worse than no cache: the watch would open onto
a confident, fully-coloured door that might be days old, where before it at
least said `Connecting…`. So the same change wired `isCheckInStale` — the
watch's longest-standing gap — giving the shared `DataFreshness` verdict all
three inputs there for the first time. Scar test:
`aDoorReadThatIsAlreadyTooOldIsNeverConfidentEvenOnTheFirstFrame`.

- **An event that cannot be DATED is not persisted at all.**
  `lastCheckInTimeSeconds` is nullable on both inbound paths, and it is the
  only thing a later process can use to judge the stored position. Storing one
  without it manufactures the exact failure the cache exists to prevent: a
  door that reads current forever, because every staleness rule has nothing to
  compare against. The refusal is a skipped WRITE, never a clear — one
  undatable event must not erase the last door the watch could vouch for.
- **The threshold is not written on the watch.** `CheckInStatusMapper` owns it
  (11 min, mirrored by `CheckInStalenessManager` and the server's `doorCommand`
  gate), so the watch cannot drift from the phone on what "stale" means.
- **"Now" comes from the poll loop, not `LiveClock`.** The watch already has a
  heartbeat while someone is looking at it, so time is read there for free, and
  the clock then stops with the screen. `LiveClock.start()` is deliberately
  unstoppable (built for a phone's unbounded foreground) and would tick for the
  life of the process after one glance.
- **The DataStore lives in a process-wide `object` (`WearStatusCache`), not a
  DI provider.** A second `DataStore` over one file throws at runtime, and on
  the watch the callers are not all in one place — a `TileService` is started
  by the SYSTEM and need not pass through the component. A `@Singleton`
  provider plus `:checkDataStoreSingleton` would be a rule to remember; a
  Kotlin `object` holding a `lazy` makes the crash unreachable however many
  entry points the platform invents. The graph takes the resulting
  `StatusCacheStorage` as a constructor dependency (like `authBridge`), which
  also keeps `Context` out of `WearComponent` so `WearComponentGraphTest` still
  builds the real graph on the JVM. **`checkDataStoreSingleton` is therefore
  deliberately NOT extended to `:wearApp`** — there is no `@Provides fun` to
  annotate, and a guarded method name matching nothing is a check that cannot
  fail.
- **The envelope is the SHARED one** — `:data`'s `DefaultStatusSnapshotStore`
  (ADR-034): schema-version gate, never-throws reads and writes, self-healing
  on corruption, clock-skew guard. The watch supplies only the DataStore
  plumbing, because `:data-local` also carries Room.
- **The watch's first on-disk file came with its first backup rules.** With
  nothing persisted the Wear app declared none, so the platform default
  (`allowBackup="true"`, empty rules) had nothing to copy; adding a file
  silently made the watch's door history eligible for Drive Auto Backup — the
  fail-open the phone's guardrail exists to prevent, on a module it did not
  cover. Fixed together: Wear `backup_rules.xml` + `data_extraction_rules.xml`,
  plus a second registration `checkWearBackupRulesExcludes` wired as a
  dependency of `checkBackupRulesExcludes` (the name `validate.sh` invokes), so
  each app's filenames are checked against its OWN rules.
- **Not cleared on sign-out.** The door's position is household state, not
  account state — unauthenticated to fetch, rendered signed out. Clearing it
  would blank a tile for someone who can still legitimately see the door and
  buy no privacy.

**Local-probe hazard hit while building this:** Gradle's VFS did not see
python-written source edits, so `:wearApp:compileDebugKotlin` reported
UP-TO-DATE and diagnostics ran against stale bytecode — a probe that "proves"
the wrong thing twice. Same family as the Konsist note below: **when a probe's
result surprises you, re-run it with `--rerun-tasks` before believing it.**

### Door update strategy (Android pushes, iOS polls — one seam, one flag)

**How each platform stays fresh is a named policy, not a platform fork.** `DoorUpdateStrategyId` (`:domain`) is a **vocabulary, not a framework**: each constant states what an implementation must PROMISE and says nothing about how. Implement it wherever it fits, and expect more than one implementation of the same constant — the phone/iOS host is `DoorUpdateManager` + a `DoorUpdateStrategy` coroutine, while **`WearHomeViewModel` honors `POLL` with its own screen-scoped loop** (10s idle, 2s while a press is waiting on the door) because the cadence depends on VM state `:usecase` cannot read. That is two hosts agreeing on a promise, NOT duplication to factor out — sharing the loop was considered and rejected, because it would make the mechanism the shared thing. `DoorUpdateStrategy` (`:usecase`) has three implementations — `PUSH` (no client timer; Android's always-shipped behavior), `POLL` (15s while visible + refresh on foreground; **iOS's default today**), and `PUSH_WITH_FOREGROUND_REFRESH` (the iOS destination once APNs delivery works). `DoorUpdateManager` (ADR-015) resolves `AppSettingsRepository.doorUpdateStrategy` against `AppConfig.defaultDoorUpdateStrategy` and runs exactly one, swapping **live** via `collectLatest` — a new value cancels the running strategy's coroutine and structured concurrency takes its timer, in-flight fetch, and visibility collector with it. UI gate on both platforms: Settings → Developer → "Door updates". **Shipped 2026-08-26:** `ios/15` (0.2.0) uploaded to TestFlight Internal — iOS live-updates for the first time (polling) — and `server/37` deployed the `apns` config (23/23 functions updated; a `validate_only` FCM send of the exact production shape was accepted, so Android door-event sends cannot fail on the new block). Remaining: ③ flip iOS's default to `PUSH_WITH_FOREGROUND_REFRESH` only after real-device push delivery is verified (simulator cannot receive push) — the installed TestFlight build is now the vehicle for that verification. Android track untouched (`android/281`; the Android app carries the seam but its default is unchanged `PUSH`, so an Android release is optional churn until something else ships). Full design + rollout: [`docs/DOOR_UPDATE_STRATEGY.md`](docs/DOOR_UPDATE_STRATEGY.md).

- **Why iOS was dark, and Phase 2's status: code complete, NOT deployed.** `EventFCM.ts` sent `data` + `topic` + `android` and nothing else — `apns: ApnsConfig` was commented out in `FirebaseServer/src/model/FCM.ts` since 2021. A data-only FCM message reaches an Apple device only with `apns.payload.aps['content-available'] = 1`. The whole iOS receive path (`AppDelegate.didReceiveRemoteNotification` → shared `FcmPayloadParser` → `ReceiveFcmDoorEventUseCase`) has been built and correct since #915; the server simply never addressed a message to it. **`getFCMDataFromEvent` now sends it** (`ApnsConfig`/`ApnsHeaders`/`ApnsPushType`/`ApnsPayload`/`Aps` added to `model/FCM.ts`, written in the FCM v1 REST API's own wire shape — matching the file's existing convention, confirmed necessary by reading how `firebase-admin` actually serializes `send()`), with 5 teeth-checked tests. **Deployment is deliberately withheld**: merging doesn't deploy Cloud Functions (only a tagged `release-firebase.sh` run does), and it is on the path that carries every Android device's door updates too, so the actual release — its own `server/N`, a changelog entry, and a check that Android still receives events afterward — is left for the maintainer. Full writeup: [`docs/DOOR_UPDATE_STRATEGY.md`](docs/DOOR_UPDATE_STRATEGY.md) § Phase 2.
- **A strategy decides WHEN to ask, never what the answer means.** Every implementation ends at `DoorRepository.fetchCurrentDoorEvent()`, or at push, which lands in the same repository. Cache, flows, and screens are identical whichever runs — that is what makes a runtime swap safe.
- **The platform reports, shared code decides.** `AppVisibilityState` is a **sink the platform writes** (`setVisible`), mirroring how door events already arrive (`FCMService` / `AppDelegate` call into shared code). No `expect`/`actual`, no bridge interface for lifecycle. Android counts started Activities in `GarageApplication` (so a rotation goes 1 → 2 → 1 and never reports a background round trip); iOS reports `scenePhase == .active` from `GarageControlApp`. It is also the test seam — there is no fake, tests construct the real object. **The value is `Visibility(isVisible, epoch)`, never a bare Boolean** — "the user came back" is an event, and an equality-conflated `StateFlow<Boolean>` drops it when the collector was suspended across the `false`/`true` pair (fast lock/unlock; iOS process suspension), leaving the return fetch silently unfired. The epoch bumps only on real `false → true`, so every return survives conflation and over-reporting stays free. Scar test: `aReturnThatConflatesWithTheDepartureStillFetchesImmediately` (fails against a Boolean).
- **Names are behaviors, never transports** (`PUSH`, not `FCM`). Push is FCM on Android and FCM→APNs on iOS; the transport is a platform fact and each platform words its own picker. Same rule as `AppBuildFact.STORE_IDENTIFIER` (§ "Shared decides, platform words it").
- **`PLATFORM_DEFAULT` is a real stored value, not a synonym for the current default.** Storing the resolved id would freeze whatever the default was the day the user first opened the picker — and iOS's default is expected to move in Phase 3, which is exactly the case it would break.
- **`currentDoorEvent` keeps `Cadence.PUSH` — do NOT relabel it `POLL`.** The annotation names what changes a node *behind the app's back*; app-initiated fetches have never changed it (`Cadence.USER_ACTION` reads "a user action **or an app-initiated fetch**", and `InitialDoorFetchManager` already writes this node the same way). Mechanically, `POLL` means a subscriber-held loop that gating can pause, so it would force `Sharing.Gated` (G4) on every derived node downstream to pause a loop no subscriber holds open. `AppVisibilityState` is likewise not a node: it drives *when* the app fetches, not any node's value, and it is a concrete class so the C1 flow sweep does not enumerate it.
- **Wear's loop has no failure backoff, and that is correct — do NOT add one.** It discards the fetch result and sleeps a fixed 10s, which would be a defect on the phone. On the watch it is bounded by construction: `onVisible()`/`onHidden()` are wired to `ON_START`/`ON_STOP`, there is no ambient or always-on mode, and `keepScreenOn` caps at 15s — so the loop lives only while someone is looking at the watch. Backoff would also be actively wrong there: the user is watching the screen now, and recovery is exactly the moment they want a fetch, not a sleep.
- **`PushDoorUpdateStrategy` deliberately does not own FCM topic subscription.** `FcmRegistrationManager` does, and those topics also carry button-health + resolved-notification traffic — swapping strategies must never silently unsubscribe a device from its notifications.

### Snooze (event-coupled, do not "fix" without an ADR)
The server's snooze model is bound to the door event timestamp that was current when the snooze was set (`SnoozeNotifications.ts:100`). Any subsequent door event silently voids it — including the ESP32-poll-triggered `Opening → OpeningTooLong` promotion at 60s (`EventInterpreter.ts:26, 194-197`). Practical consequence: **a stuck-`OPENING` or stuck-`CLOSING` door cannot meaningfully be snoozed** with the current model. Submit during a transition fails with HTTP 404 (`:152-158`); the client maps this specifically to `ActionError.SnoozeEventChanged` → `SnoozeAction.Failed.EventChanged` and surfaces a "Door state changed before snooze could apply" snackbar in `ProfileContent`. Other HTTP error codes still map to the generic `NetworkFailed`. Not a regression — the underlying server design has been this way since 2024-11-18 (`3e73f7384`). Full design + rationale + source pointers + verification table: [`docs/SNOOZE_BEHAVIOR.md`](docs/SNOOZE_BEHAVIOR.md). Don't unilaterally remove the timestamp check; if a redesign is wanted, write an ADR first.

### Code Patterns
- No bare top-level functions — group in a named `object {}` for discoverability (Composables exempt). Enforced by `checkNoBareTopLevelFunctions` (in `validate.sh`). See ADR-009
- No extension functions on generic types (e.g., `FcmPayloadParser.parse(data)` not `Map.asDoorEvent()`)
- No `*Impl` suffix on implementations — use descriptive prefixes (`Network*`, `Cached*`, `Firebase*`, `Default*`). Enforced by `checkNoImplSuffix` (in `validate.sh`). See ADR-008
- Generic naming over platform-specific terms for app-scoped classes: `AppStartup.run()` not `AppStartupActions.onActivityCreated()`. App-scoped code should be platform-agnostic (KMP target). Only call sites in Activities know about Android lifecycles
- **UseCases that need an id token self-wrap auth — never expose `idToken` in `invoke(...)`.** The convention: inject `EnsureFreshIdTokenUseCase` and `AuthRepository`, then read `authRepository.authState.value`, gate on `AuthState.Authenticated` (return a typed `NotAuthenticated` error otherwise), call `ensureFreshIdToken(authState)`, and pass `idToken.asString()` to the repo method. Canonical: `PushRemoteButtonUseCase`, `SnoozeNotificationsUseCase`, `FetchButtonHealthUseCase`. ViewModels then call `useCase()` with no token argument and handle the typed result. The error sealed type must include a `NotAuthenticated` variant so the gate has a typed return path; reusing `Forbidden` is wrong (Forbidden = server denied, NotAuthenticated = local check). When the underlying repo method takes no token (e.g. `fetchSnoozeStatus()`), no wrapping is needed
- **UseCase return types: prefer `AppResult<T, E>` for fetches and mutations** so callers can react to typed failures (`when` is exhaustive on the sealed `E`). Pass-through "fire and forget" UseCases that return `Unit` swallow the error path — fix them at the source. Sealed types like `AuthState` (`Authenticated`/`Unauthenticated`/`Unknown`) are themselves typed results and don't need wrapping in `AppResult`. Avoid lambda-based generic helpers (`AuthenticatedAction<E>`) — kotlin-inject + kotlin-inject DI prefers concrete typed deps
- **No `open class` for testability — use interface + `Default*` impl.** `open class X` exists in this codebase only when tests need to substitute behavior, which is the wrong direction: production code can accidentally extend it too, and the test fake is forced to call a real constructor with real deps. Convert to `interface X` + `class DefaultX : X` so test fakes implement the interface directly with no production constructor args (canonical: `RegisterFcmUseCase` after PR #669, `ReceiveFcmDoorEventUseCase`). **The exception is an `abstract class` that exists to SHARE implementation between concrete siblings that must not diverge** — not to let a test substitute anything. Canonical: `WearVoiceViewModel` (wear 0.6.0), whose two subclasses differ only in which door they act on; the subclass boundary is also what carries the safety property, since `WearSimulatedVoiceViewModel`'s constructor is asserted to have no route to the remote button. A single class taking the collaborator as a parameter could make no such promise — it would depend on the call site rather than the type. Don't "fix" that hierarchy into an interface.
- **Flow vs StateFlow in UseCase return types — match the upstream, never wrap.** Default to `Flow<T>` so lifecycle and coroutine-scope ownership are explicit. Return `StateFlow<T>` only when the UseCase is a direct pass-through of an upstream `StateFlow` (no `.map`, no transformation) — and even then, the cache semantics are the repository's, not the UseCase's. **Never `stateIn(...)` a UseCase Flow inside a ViewModel that itself exposes a `StateFlow` derived from the same upstream** — the wrap-then-rewrap layer hides timing bugs (PR #283 race). Pass the reference through. Canonical pattern in this repo: `ObserveAuthStateUseCase`, `ObserveSnoozeStateUseCase`, `ObserveDoorEventsUseCase.current()`, and `ObserveDoorEventsUseCase.recent()` all return `StateFlow` because the repo's flow IS a StateFlow and the VM exposes it by reference (ADR-022); `ObserveDoorEventsUseCase.position()` and `ObserveFeatureAccessUseCase.functionList()` return `Flow` because they `.map { ... }` (a transformation, not a pass-through). When a UseCase needs to combine multiple flows and return a single observable value, see the next entry on `stateIn(applicationScope, Eagerly)`.
- **VMs that wrap a Singleton-repo StateFlow with a `LoadingResult<T>` mirror MUST seed the initial value from `upstream.value`.** A mirror is needed when the VM layers loading semantics over the underlying data (e.g. setting `Loading(prev)` during a user-initiated refresh, then back to `Complete`). The naive seed `MutableStateFlow(LoadingResult.Loading(null))` causes a one-frame `Loading` render on every fresh `NavBackStackEntry` — door icon flashes UNKNOWN→actual, history list flashes empty→full, etc. Correct seed: `MutableStateFlow(LoadingResult.Complete(observeX().value))`. Requires `observeX()` to expose `StateFlow` (per the ADR-022 pass-through rule above) so `.value` is synchronously readable. Canonical: `DefaultHomeViewModel._currentDoorEvent` (PR #738) and `DefaultDoorHistoryViewModel._recentDoorEvents` (PR #739). The collect lambda in `init {}` still runs to receive future updates.
- **UseCases that combine flows expose `StateFlow` via `stateIn(applicationScope, SharingStarted.Eagerly, initial)`.** A `combine(...)` result is naturally a cold `Flow` — first emission to a fresh subscriber is async and the consumer reads `Loading` for a frame on every fresh `NavBackStackEntry`. To deliver a synchronously-readable cached value, the UseCase wraps the combine with `stateIn` keyed on `applicationScope` (lives for app lifetime) with `Eagerly` (combine starts immediately and never stops). The provider must be `@Singleton` so the eager combine runs exactly once per process — multiple instances would each spin up their own collector with their own initial value, defeating the cache. `ComponentGraphTest` `assertSame` is the enforcement mechanism. Canonical: `ComputeButtonHealthDisplayUseCase` after PR #739. The `Eagerly` vs `WhileSubscribed` choice is keyed on **upstream cost**, not taste: `Eagerly` when the upstream is cheap in-memory `StateFlow`s (running the combine forever costs nothing); `WhileSubscribed(5_000)` only when collecting costs battery, IPC, or network — it pauses the expensive upstream while **retaining** the last value (`replayExpirationMillis` defaults to `Long.MAX_VALUE`, so it does NOT re-emit `initialValue` after the timeout; a returning subscriber reads the cached value synchronously). Canonical for the gated shape: `ObserveWatchAppStatusUseCase` (15s Play Services poll upstream). Never `WhileSubscribed` on a repository-owned `StateFlow`, where an emission landing in the dead window is lost forever. Full criterion + graph rules: `MobileGarage/docs/DATA_GRAPH_PLAN.md`.
- **Cold-start fetches belong in app-scoped managers, not VM `init {}`.** Per-VM init fetches fire on every fresh `NavBackStackEntry`, causing redundant network round-trips on every tab tap. With FCM covering live updates while the app is open, the only fetches that need to happen are (a) cold-start once per process, (b) user-initiated (pull-to-refresh, alert action). The cold-start path lives in a `@Singleton` manager with idempotent `start()` (mirrors the `FcmRegistrationManager` pattern), invoked from `AppStartup.run()`. Singleton scope guarantees the fetch fires exactly once per process even when `MainActivity.onCreate` re-fires on rotation/Activity-restart. Canonical: `InitialDoorFetchManager` after PR #731 — `DefaultHomeViewModel` and `DefaultDoorHistoryViewModel` both default `fetchOnInit = false`.
- **Route wrappers consume the horizontal `safeDrawing` inset.** `MainActivity.onCreate` calls `enableEdgeToEdge()` (required for Android 15+, target SDK 35), letting content draw under system bars. Material 3 `Scaffold` consumes **vertical** insets via its `topBar`/`bottomBar` slots and exposes the remaining vertical inset as `innerPadding` — but does NOT touch horizontal insets. Without explicit horizontal handling, a side display cutout (camera notch on a phone in landscape) lets content draw under the cutout. The route wrappers (`RouteContent`, `DashboardRouteContent`, `ThreePaneRouteContent`) own horizontal padding per the SPACING_PLAN single-source rule, so they also own horizontal inset consumption: `Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))` on each wrapper's outer Box. Horizontal-only is deliberate — re-consuming vertical would double-pad the system bars. Landed in PR #736 (2.16.4).
- **Edge-to-edge bottom inset propagates to body-bottom content via `LocalContentEdgeInsets`.** `Main.kt`'s Scaffold body wrappers publish what edge insets the body content should observe per layout mode: Compact = `WindowInsets(0)` (bottomBar covers gesture nav, topBar covers status bar); Rail / None = `WindowInsets.safeDrawing.only(Bottom)` (no bottomBar so the gesture nav reaches the body). Two leaf-side APIs read the local: (a) **`safeListContentPadding()` in `Spacing.kt`** — for screen-level `LazyColumn` `contentPadding`. Combines the 8/24dp visual chrome clearance with the published bottom inset. Top is always 8dp (TopAppBar covers the status bar in every mode; never propagated to leaves). Used by Home, History, Settings, Function list. (b) **`Modifier.windowInsetsPadding(LocalContentEdgeInsets.current)`** — for non-LazyColumn body-bottom content (action rows, footers). Adds the propagated bottom inset as visible padding. Used by `DiagnosticsContent`'s action `Column` (Export CSV / Clear all). The contract is: **outer layers publish what insets the body content should observe; leaves read the local via the appropriate API for their shape.** **`asPaddingValues()` on raw `WindowInsets.safeDrawing` is forbidden** in app code (enforced by `checkNoRawSafeDrawingPaddingValues` lint, exempt only for `Spacing.kt`) — it's NOT consumption-aware and would double-pad whatever the body wrapper already padded for. The 2.16.12 → 2.16.13 → 2.16.15 sequence is the cautionary tale: 2.16.12 used raw `asPaddingValues` and double-padded by status-bar height in Compact (regression); 2.16.13 fixed the LazyColumn case via `LocalContentEdgeInsets`; 2.16.15 fixed the parallel Diagnostics action-Column case (action rows weren't migrated when the bridge was added). Verification: `SafeListContentPaddingCanaryPreview` in `HomeDashboardPreviews.kt` is a synthetic side-by-side fixture that visualizes `safeListContentPadding()` directly (red border + green interior at 24dp baseline vs 72dp with `PreviewWithSimulatedInsets(48.dp)` injected). The visible diff between halves in a single PNG is the proof the bridge propagates. Real-screen canaries don't work for this — Layoutlib renders LazyColumns at scroll position 0 so the bottom contentPadding doesn't push anything visible (first attempt at the canary failed for exactly this reason; documented inline). Adding new chrome (snackbar slot, side panel) only requires the body wrapper to publish a different `WindowInsets` value — leaves are unchanged. **Don't revert any leaf to `Spacing.ListContentPadding` in screen-level scrollables** — that's the legacy fixed value that won't track future inset changes; reserve it for scrollables NOT at the body's bottom edge (e.g. `DiagnosticsContent`'s LazyColumn which has an action row below it). Pre-2.15.0's first iteration used per-screen padding; rail + 3-pane work in 2.16.x exposed the gesture-nav coexistence problem; the bridge + lint + canary cleanup landed across `android/226` (2.16.12, original buggy bridge), `android/227` (2.16.13, LocalContentEdgeInsets fix), `android/228` (2.16.14, lint + canary), and `android/229` (2.16.15, Diagnostics action-row fix).
- **Avoid auth-state feedback loops in `combine(authRepository.authState, ...)` watchers.** `AuthRepository.refreshIdToken()` writes a new `Authenticated` instance to `_authState.value` (different `idToken` field, same is-authed boolean). Any code path that (a) is observed by `combine(authState, ...)` AND (b) triggers `EnsureFreshIdTokenUseCase` (directly or via a self-wrapping UseCase) creates a feedback loop: emission → fetch → token refresh → authState change → emission → ... When wiring a watcher, project to `it is AuthState.Authenticated` (a boolean — token refreshes don't change the value) BEFORE combining: `authRepository.authState.map { it is AuthState.Authenticated }.distinctUntilChanged()`. Hit this in PR #672 — `ButtonHealthFcmSubscriptionManager` was looping after 2.12.0's auth-wrap of `FetchButtonHealthUseCase`. Fix shipped in 2.12.1 (#672)
- **Stale-while-revalidate for repo-owned `LoadingResult<T>` state.** When a repository owns a `MutableStateFlow<LoadingResult<T>>` and supports refresh, do NOT overwrite a `Complete<T>` value with `Loading` (during fetch start) or `Error` (on failure). The previous good value is the best information available — keep it visible until a fresh `Complete` lands. Initial fetches with no prior `Complete` data still write `Loading`/`Error` as before. Mapping `Error → Loading` in display logic without a retry mechanism leaves the UI stuck on Checking on transient failures; SWR is the actual fix. Canonical: `NetworkButtonHealthRepository.doFetchButtonHealth` after PR #672 — gates both the fetch-start `Loading` write and the HTTP/connection-error `Error` write on `current !is LoadingResult.Complete`
- **String style: sentence case for headings, no em dashes (`—`) in user-visible strings.** Headings, section labels, info-sheet titles, and other UI text use sentence case (only the first word capitalized) — `"Door status"`, not `"Door Status"`. Em dashes are forbidden in user-visible strings (UI labels, body text, warning chips, info-sheet bodies, transit-warning tags). Replace with periods (most natural — splits two ideas), commas (parenthetical clarification), or colons (definition). Loading-state subtitle placeholders are descriptive (`"Loading…"`), never glyph-only (`"—"`). Em dashes are still fine in code comments, KDoc, and `@Preview` names — those are tooling-internal, not user-visible. The 2.16.9 sweep (`android/223`) cleaned up 8 user-visible strings + 4 test assertions; if you find more during a future change, fix them in the same PR. There's no automated lint for either rule yet (would need to inventory which `String` literals are user-visible vs internal); keep these in mind when reviewing new strings.
- **Spacing tokens.** When adding spacing values, reach for the named token in `androidApp/.../ui/theme/Spacing.kt` (`Spacing`, `CardPadding`, `DividerInset`, `ButtonSpacing`, `ParagraphSpacing`, `ContentWidth`) before a raw `.dp` literal. Names describe role, not value. The macro rule: **the parent owns the gap between its children; the child owns everything inside itself.** A composable should never apply `Modifier.padding(top = ...)` to itself — that claims ownership of the gap above it, which is the parent's job. Use `Arrangement.spacedBy(...)` on the parent instead. Full proposal + token catalog: [`MobileGarage/docs/SPACING_PLAN.md`](MobileGarage/docs/SPACING_PLAN.md). Single source of horizontal layout (padding + max-width + centering) lives at `Main.kt`'s `RouteContent { ... }` wrapper for single-pane and `DashboardRouteContent { ... }` for the wide-screen Home dashboard — child screens must NOT re-apply. **Container-owned vertical rhythm** (since 2.16.29): every screen-level `LazyColumn` uses `verticalArrangement = spacedBy(Spacing.BetweenItems = 16.dp)` and `safeListContentPadding().top = 16.dp`. Pre-2.16.29 each `Section`-using page (Home/Settings/History) added an extra 8 dp via `Spacing.SectionHeaderTop` (deleted), creating a visible inconsistency between Section pages (16 dp above first item) and bare-list pages like Diagnostics/Function list (8 dp). Now uniform 16 dp everywhere; same rhythm regardless of whether items are `HomeSection`/`SettingsSection`/`HistoryDaySection` wrappers or bare rows. Audit pattern from 2.16.30: grep `Modifier.padding(top|bottom|vertical = ...)` at the root of any Composable's modifier chain — these usually claim a gap that the parent should own.

- **Derive defaults from named constants instead of hardcoding magic numbers.** Canonical example: `domain/.../NavigationRailLayout.kt` (added 2.16.31). Pre-2.16.31 the Wide-mode NavigationRail's default top padding was the literal `8` in 8 places (`DataStoreAppSettings`, `FakeAppSettingsRepository`, `ProfileViewModel`, 5 preview call sites). The relationship between `8` and `Spacing.ListContentPadding.top` (16 dp) was implicit and fragile — a future bump of the body content padding would silently misalign the rail. Now the default is `BODY_CONTENT_TOP_DP - RAIL_INTRINSIC_PILL_OFFSET_DP` (16 − 8 = 8). The pattern: when a single integer/dp default exists in multiple places AND it has a derivable relationship to another constant (even if the relationship involves an empirical "M3 internals" adjustment), extract both into named `:domain` constants and define the default as their derived expression. Pin the relationship with a unit test (`SpacingTest.navRailBodyContentTopMatchesListContentPaddingTop` asserts `Spacing.ListContentPadding.top.value == NavigationRailLayout.BODY_CONTENT_TOP_DP`). The user can still override the persisted value; only the default returned when no override exists comes from the derivation. Apply this pattern when you encounter another magic-number default that exists in multiple places.
- **Adaptive layout decisions go through `AppLayoutMode`, never raw `LocalAppWindowSizeClass.current` or `LocalConfiguration.current.screenWidthDp`.** `AppLayoutMode` (in `androidApp/.../ui/AppLayoutMode.kt`) is a sealed type — `Compact`, `Wide`, `Expanded` — that owns four properties consumers query: `visibleTabs` (which tabs the nav chrome shows in this mode — drives both bottom nav and rail), `navPlacement` (where the chrome lives: `Bottom` / `Rail` / `None` — Compact = Bottom, Wide = Rail, Expanded = None), `mergedRoutes` (back-stack-entry redirects, e.g. `History → Home` on Wide and Expanded), and the activation thresholds (in `Companion.fromSize(widthSizeClass, widthDp)`). Compact uses `WindowWidthSizeClass.Compact` (<600dp), Wide uses `Medium`+ (≥600dp), Expanded uses a custom raw-dp threshold `EXPANDED_THRESHOLD_DP = 1200` so phones in landscape (~916dp) and foldables open in landscape (~1132dp) stay on Wide; only tablets in landscape (1280dp+) and ChromeOS get 3-pane. Composables call `currentAppLayoutMode()` or take `AppLayoutMode` as a parameter and pattern-match on it. Adding a screen, changing a threshold, or introducing a fourth mode is a single-file edit — the sealed-type `when` exhaustiveness forces every consumer to handle the new case. Enforced by two lints (in `validate.sh`): `checkAppLayoutModeBoundary` forbids `LocalAppWindowSizeClass.current` reads outside `AppLayoutMode.kt`, and `checkNoLocalConfigurationDimensionReads` forbids raw `LocalConfiguration.current.screenWidthDp/screenHeightDp` reads outside `AppWindowSizeClass.kt` (where `LocalAppWindowWidthDp` is computed and re-published). When you need a tighter dp threshold than M3 size classes can express, add a parallel `Local*Dp` from `ProvideAppWindowSizeClass` and read it from `AppLayoutMode.kt` — never sprinkle `LocalConfiguration` reads in screen code (size class can lag the raw configuration during foldable unfold / multi-window resize on some OEM Android variants, which is why the lint exists). The dispatch table is `RouteEntryFor` in `Main.kt` — a `when (canonicalScreen)` arm per `Screen.X` that picks the right wrapper (`RouteContent` vs `DashboardRouteContent`) and body. **Chrome placement is handled at the Scaffold level in `AppNavigation`**, not at the per-route arm: the Scaffold's `bottomBar` slot keys off `navPlacement == Bottom`; Wide wraps `NavDisplay` in a `Row` with `NavigationRailLeft` as a sibling. **Inset rule for the rail:** `NavigationRailLeft` claims the start safe-drawing inset via its `windowInsets = safeDrawing.only(Start)`; the content sibling declares `consumeWindowInsets(safeDrawing.only(Start))` so route wrappers' existing `safeDrawing.only(Horizontal)` reading transparently shrinks to "end side only" — no double padding on devices with a side display cutout. **Rail item placement is user-configurable** (`NavigationRailItemPosition` enum: `CenteredVertically` / `TopAligned`, default Top-aligned since 2.16.26). The toggle + extra top-padding stepper live behind Settings → Developer → Nav rail (consolidated into a single bottom sheet in 2.16.26, defaults derived in 2.16.31 — see `NavigationRailLayout` for the math). When **Top-aligned**, the selected indicator pill's top edge sits at the same y as the body's first content row top (the `STATUS` header on Home, `ACCOUNT` on Settings, etc.) — alignment landmark is the **indicator pill top edge**, not the icon glyph or label text. The default extra padding (8 dp) was empirical through 2.16.10/2.16.11 iteration and codified in 2.16.31 as `NavigationRailLayout.DEFAULT_TOP_PADDING_DP = BODY_CONTENT_TOP_DP - RAIL_INTRINSIC_PILL_OFFSET_DP` (16 − 8 = 8), pinned by a unit test. The 8 dp `RAIL_INTRINSIC_PILL_OFFSET_DP` captures `M3 NavigationRailVerticalPadding` (4 dp) + `NavigationRailItem`'s own pre-pill padding (4 dp), neither of which is exposed by `androidx.compose.material3` — drift risk noted in the constant's KDoc. Earlier iterations tried `header`-slot Spacer and content-side `padding(top = X)` approaches; both were fragile and got reverted. The current pattern is a single `weight(1f)` Spacer **below** the items inside `NavigationRail`'s `ColumnScope` content slot for Top-aligned (`weight(1f)` Spacers above AND below for Centered); the indicator-pill alignment is achieved via the user-controlled `navigationRailTopPaddingDp` setting padding the items downward by the right amount. **Centered mode** (Gmail / YouTube tablet style) remains available as the alternative — useful when alignment-with-content isn't the goal. Pre-2.15.0 history: four raw size-class reads scattered across `Main.kt`; consolidation landed in `android/210` (#704), Expanded mode in `android/214` (3-pane), the 1200dp threshold in `android/221` (#746) after observing landscape-phone 3-pane was too cramped, the rail in `android/224` (#752) after observing the bottom bar wasted vertical real-estate on landscape phones / tablets in portrait, the rail items got centered in `android/225` (#755), the user-configurable position toggle landed in `android/237` (2.16.23), the consolidated bottom sheet + Top-aligned default in `android/240` (2.16.26), and the derived default in `android/243` (2.16.31).
- **Data-only HIGH-priority FCMs wake the app process — every push has a battery cost.** When choosing FCM cadence, default to **transition-only** (server fires only on state changes), not heartbeat. A 1-min heartbeat = ~1440 wake-ups/day per device, comparable to a chat app receiving constant trickle messages. For freshness UX, prefer (a) tighter server-side detection cadence (cheap server-side) + (b) cold-start fetch on app open. The button-health 2026-05-10 review converged on this: server pubsub at 1 min, FCM only on transitions, `lastPollAtSeconds` carried through for the OFFLINE label but the client does NOT use it for a watchdog (because without heartbeats, `lastPollAtSeconds` only updates at FCM transitions — a watchdog comparing it to wall-clock would catch nothing the OFFLINE FCM doesn't already catch). When you find yourself proposing heartbeat FCMs, audit the per-device cost first.
- **Multi-pane: per-pane behavior is the default; cross-pane is opt-in with a clear UX win.** The wide-screen Home dashboard ships independent scroll AND independent pull-to-refresh per pane (matches what each screen does on phone). Pre-2.15.1 briefly wired pull-to-refresh to fire both fetches on either pane via an `onRefreshExtra` parameter; reverted in 2.15.1 as unnecessary surface area without a clear UX win. The shared `NavEntry` already gives both panes shared `ViewModelStore` + shared in-flight state (e.g. `SnoozeAction.Sending` is one VM instance read by both panes), so cross-pane sync happens naturally where it matters. When extending the dashboard with another shared affordance, the question to ask first: does a single user gesture conceptually scope to one pane or both? If one pane, scope it there. The "single screen" framing creates redundant fetches and is harder to revert later.
- **Compose modifier-order trap: `widthIn(max=)` MUST come before `fillMaxSize`.** `fillMaxSize` first sets `minWidth = maxWidth = parent.maxWidth`. The subsequent `widthIn(max = X)` then becomes a no-op because Compose's `SizeModifier` coerces `maxWidth >= minWidth` — it cannot shrink `maxWidth` below the existing `minWidth`. With `widthIn(max=)` first, `maxWidth` is capped to `X`, then `fillMaxSize` sets `[X, X]`. Rendered result: child renders at `X` and the parent Box's `contentAlignment` centers it. Hit this in `RouteContent.kt` — first generation of the tablet screenshot showed full-canvas content (cap was a no-op); reordering fixed it. The bug is invisible on phones (no `widthIn` activates below 640dp) so the only catch is a wide-canvas screenshot fixture. Documented inline in `RouteContent.kt`.
- **Composable params for production-visible UI must be required, not nullable-with-default.** A `null` default lets fixtures (previews, instrumented tests) silently omit a piece of UI that production always renders, and the framed README screenshot then diverges from what users see. Make the type system enforce parity. Canonical example: `HomeContent.deviceCheckIn` flipped from `DeviceCheckInDisplay? = null` to required in #625, which surfaced 7 silent test gaps the same day. Apply the same rule to any new Composable param whose absence would be a UI bug
- **In-flight UI affordance — pick the pattern by surface.** When showing in-flight feedback for a user action that suspends:
  - **Settings rows / icon-led rows**: `CircularProgressIndicator` ringing the leading icon. Box-wrap the icon, overlay a thin (2dp stroke) ring slightly larger than the 24dp icon. Icon stays at full alpha so the row reads "current state, in flux" — not "loading from scratch". Canonical: `SettingsRow.inFlight` opt-in param after PR #674 (snooze row).
  - **Buttons (`Button` / `OutlinedButton`)**: swap the leading icon for a small (20dp) `CircularProgressIndicator`, change the label to a `-ing…` form, and set `enabled = false` so a second tap can't queue another action during the wait. Canonical: Diagnostics "Clear all diagnostics" button after PR #675.
  - **Shared VM contract**: expose `StateFlow<Boolean>` for the action's in-flight state. The action method sets `true` before the suspend call and `false` in a `try/finally` so cancellation/throws never leave the flag stuck. The VM may already have richer state (e.g. `RemoteButtonViewModel.snoozeAction: SnoozeAction.Sending`) — derive the boolean from it; don't add a duplicate field
- **Tap-to-copy clipboard with API-gated Toast.** When a user-tappable surface copies a value to the clipboard, write via `LocalClipboardManager.current.setText(AnnotatedString(value))` and gate any "Copied" Toast to **`Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU`** (Android < 13). Android 13+ shows the OS's own clipboard preview chip after `setText`, so app-side Toast on top of that is duplicate confirmation noise. Canonical: `VersionBottomSheet` rows in `ProfileContent` (PR #718). Don't reach for an in-app Snackbar inside a `ModalBottomSheet` — the SnackbarHost lives in the screen Scaffold above the sheet, not inside it; Toast is the right primitive here even with the gate.
- **`ModalBottomSheet` content must own its scroll.** The Material 3 `ModalBottomSheet` provides the sheet container, drag handle, and dismiss behavior — but no internal scroll. When the sheet's natural height exceeds the available viewport (landscape phones, small windows, large font scale, future content additions), a non-scrolling content root will silently clip overflow at the bottom and rows there become unreachable. Default: apply `Modifier.verticalScroll(rememberScrollState())` to the outer `Column` of every `*SheetContent`. The three production sheets (`AccountBottomSheet`, `SnoozeBottomSheet`, `VersionBottomSheet`) all do this after PR #728. The bug was invisible in portrait on a normal phone with default font size — only fired when the sheet got tall (long sign-in name, expanded snooze options) or the viewport got short (landscape).
- **Visibility transitions for sections — use `AppAnimatedVisibility`** (in `androidApp/.../ui/theme/AppAnimatedVisibility.kt`). Project default for content that fills the parent's width and only changes its height (Settings sections, alert banners, conditionally-shown rows). Bakes in `expandVertically() + fadeIn()` / `shrinkVertically() + fadeOut()`. Compose's stock `AnimatedVisibility(visible = ...)` defaults to 2D `expandIn`/`shrinkOut` — that read as an unintentional horizontal zoom in the Developer section, fixed in 2.13.5. Reach for the upstream `AnimatedVisibility` only when 2D animation is intended (a card growing in place, a popover); document the deliberate choice when you do.
- **Compose preview wrapper — pick by component vs screen** (in `androidApp/.../theme/PreviewSurface.kt`):
  - `PreviewScreenSurface` (`fillMaxSize`) — for screen-level Composables that fill the device viewport in production (e.g. `HomeContent`, `FunctionListContent`, `Settings`). Dark-mode previews paint the dark page across the entire canvas, matching production.
  - `PreviewComponentSurface` (`wrapContentSize`) — for tiny components that don't fill the device (pills, icons, buttons). Theme background paints only behind the component; reference PNGs become 1–6 KB intrinsic-sized captures instead of ~20 KB phone-canvas captures with mostly-empty themed background.
  - **AGP screenshot tests have no "render at intrinsic" mode.** Captured PNG dimensions = canvas dimensions, always. Without `widthDp`/`heightDp` on `@Preview`, the canvas is the default phone viewport (~1080×2400). The Surface modifier inside the wrapper controls how much of that canvas gets themed; it cannot shrink the canvas itself. Split shipped in `android/195` (#645).

## Known Limitations

1. **Root CA Expiration**: Hard-coded certificate expires in 2036
2. **Polling Overhead**: ESP32 polls server; could be optimized with server-side waiting
3. **Button Race Condition**: Device crash after button press but before ack could cause double-press
4. **Reset Recovery**: FreeRTOS implementation needs hard reset testing (Arduino version has physical reset wire)