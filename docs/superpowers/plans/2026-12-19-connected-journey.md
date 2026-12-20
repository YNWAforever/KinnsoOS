# Connected Traveller Journey Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Exercise three reviewed starter journeys and the closed matching control on a verified disposable local stack.

**Architecture:** Use the existing connected Next build and worker ownership checks. Load bundled editorial data and local Places through real endpoints. Run the closed and matching cases through dedicated loopback Playwright profiles and capture a private QA readout.

**Tech Stack:** Journeys, Next.js, TypeScript, Playwright Chromium, local Supabase, Node test runner.

**Spec:** `docs/superpowers/specs/2026-12-19-connected-journey-design.md`

## Global Constraints

- Work in `codex/connected-journey-20261219` only. Keep PR #152, production, hosted SQL, legacy sites, SEO boundaries and discovery measurements outside this work.
- Only verified disposable local targets and test accounts. Fail closed before writes. Preserve unrelated rows, existing fixtures and permanent mappings. Never log credentials, auth state, private content or raw bodies. Keep evidence in the ignored worktree workspace.
- Production promotion and SEO migration on hold. Signup disabled, pilot closed, v2 tracking off. Booking request-only. Payments, paid scans and automatic publishing off.
- Use actual HTTP handlers, database and forms. Do not stub successful responses. Keep browser traffic local. Only simulate a lost response after the server accepts the request. Use serial workers, trace/video/screenshots off by default. Keep the source manifest current.
- Work from `apps/journeys` for commands. The controller prepares the target and runs `node scripts/build-connected-local.mjs` on clean commits. Use `node node_modules/@playwright/test/cli.js test --config=playwright.connected-journey.config.ts` for this isolated suite.

## Review Focus

1. A real traveller link must use the approved origin and path before the test navigates its path and query on loopback.
2. Closed access and genuine empty inventory need different assertions.
3. A returning guest must recover the stored copy with an edit, even when guide matching is denied.
4. A lost response must produce exactly one saved request with the original request ID.
5. Fixture failures and reruns must preserve permanent mappings and clean up only owned data.

---

### Task 1: Connected fixtures and catalogue coverage

**Files:** Create `playwright.connected-journey.config.ts`, `tests/e2e/helpers/connected-journey.ts` and `tests/e2e/connected-journey.spec.ts`. Modify `scripts/source-manifest.json`. Extend `scripts/start-connected-local.mjs` only if necessary for guarded loopback profiles. Reuse the existing test target guard and local fixture helpers.

**Interfaces:** Produce `createConnectedJourney()` returning a Promise of owned scenario data for `nara`, `westKowloon` and `kualaLumpur`, local traveller sign-in inputs, and async `cleanup()`. Document actual keys and profile URLs in the report for Task 2. Keep all setup and teardown inside the verified target.

- [ ] Write failing Playwright cases for MCP `kinnso_search_starters` and `kind=starters` parity on Nara with `lang=ja`, distinct planner and Studio links, and a 403 from the closed control on a valid destination.
- [ ] Run `node node_modules/@playwright/test/cli.js test --config=playwright.connected-journey.config.ts --list` and check the missing setup fails before implementing it.
- [ ] Implement the two profiles, verify ownership and current build, provision disposable mapped destinations and local eligible itineraries for Nara and West Kowloon, and a mapped empty Kuala Lumpur. Check real catalogue and matched responses. Require an approved HTTPS planner link before converting only its path and query to loopback. Check setup failure, teardown and rerun behavior.
- [ ] Run discovery again, `npm run typecheck` and `npm run source:pack`. Confirm the intended tests are selected and package checks pass. Commit only the named files. Coordinate the clean build with the controller and verify actual connected outcomes.

### Task 2: Traveller browser journeys and internal QA

**Files:** Extend `tests/e2e/connected-journey.spec.ts` and `tests/e2e/helpers/connected-journey.ts`. Keep changes to existing product files limited to reproducible integration defects with a failing regression and scoped review. Record observations privately under `.superpowers/sdd/2026-12-19-connected-journey/`.

**Interfaces:** Consume Task 1's local test profiles and verified scenario data. Use the normal form labels, same-tab navigation, local sign-in and booking/request history UI.

- [ ] Write the desktop Nara and mobile West Kowloon journeys. Assert real entry links, confirmed device-only save, edited dated trip restored after leaving, matching guide, sign-in return, date opt-in with preserved party and message, and no early booking. Exercise explicit submit, status and withdrawal.
- [ ] Exercise West Kowloon lost acknowledgement and reload. Assert recovery of the same command and count one database row after explicit retry. Verify the actual submitted dates.
- [ ] Cover Japanese Kuala Lumpur save, return and edit with an empty shelf, and a usable saved trip with hidden shelf under the closed control. Check key views for overflow, keyboard access and absence of journey-flow writes. Record supply and language issues separately.
- [ ] Run focused cases against the controller's clean build, diagnose real failures and rerun. Verify `npm run typecheck`, changed-file ESLint and `git diff --check`. Commit scoped changes.
- [ ] Controller runs a fresh final connected build and the complete rehearsal twice, checks cleanup, Node suite and source package, reviews results independently and records the prioritized dogfooding findings and coverage limits. Leave the local branch ready for review.
