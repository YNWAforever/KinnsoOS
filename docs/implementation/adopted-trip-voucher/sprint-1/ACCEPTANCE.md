# Sprint 1 acceptance checks

Use [scenarios.json](scenarios.json) for expected balances and time boundaries. It is a test specification, not a database seed. Create synthetic IDs with the repository's fixture helpers. Every case begins from an independent fixture unless it explicitly replays the same operation.

## Required evidence

| ID | Exercise | Pass condition |
| --- | --- | --- |
| S01 | Start with all voucher controls disabled. Attempt pilot publication, claim and presentation through the app and RPCs. | No pilot writes. Ordinary guide adoption, existing non-pilot offers, redemption and booking behaviour still work. |
| S02 | Publish the approved test binding. Retry the same UUID. Change the terms before approval, switch company, use a stale revision, unrelated branch, mismatched creator or missing rights. | Only the valid case reserves HK$500 once. Invalid cases leave state unchanged. Both approvals must match the final terms. No generic update can undo the binding. |
| S03 | Two independent activations compete for a single HK$500 enforced budget. Test unenforced, absent, wrong-currency and insufficient funds. | Only one activation succeeds. Balance stays HK$500, free balance HK$0. Competing debits and disabling enforcement cannot consume reserved funds. |
| S04 | Sign in during adoption, retry trip creation and adoption, rename or move the copied stop, then re-adopt. Disable optional analytics. | One eligible account per campaign. The original clock, creator and source tuple persist. Replaying either command does not duplicate its result. No stock consumed. |
| S05 | Use a manually copied stop, saved guide, guest import, district itinerary, self-referral, private share, withdrawn version, or a shop note with the same name. | No pilot entitlement from unapproved sources. Valid ordinary trip actions remain available. A changed source is reviewed before eligibility. |
| S06 | Start two eligible actors with 19 issued. Send simultaneous claim requests from separate database sessions. Repeat in reversed client order. | One success and one sold-out result. Exactly 20 issued, 20 immutable attributions, one new claim and zero debits. Do not rely on which actor wins. |
| S07 | Drop the successful response after database commit. Retry same UUID, then change offer with that UUID. Submit another UUID for the same adoption. | Original claim ID recovered despite sold-out stock. Different payload conflicts. No additional claim or quota usage. Missing or stale identity cannot recover a receipt. |
| S08 | Delete the trip occurrence before claim, then repeat after claim. Sign in on another device. | Before claim require verified re-adoption of the identical binding and preserve the first clock. After claim the wallet still shows the same record. Other accounts cannot list or present it. |
| S09 | Present, lose the reply, repeat its UUID, request a fresh code and advance time across the five-minute boundary and voucher expiry. | Replay exposes no secret. A fresh generation invalidates its predecessor. Expiry is exclusive. No extension, extra claim or recycled quota. Do not test this by enabling a live redemption. |
| S10 | Stop enrolment, stop issuance, then separately suspend presentation. Test an unknown network outcome, storage denial and switching account. | Each control has the intended effect. Prior claims remain readable to their owner. No false success. Clear the previous actor's private UI and do not persist codes. |
| S11 | Inspect generic offers, direct table reads, shares, exports, MCP and telemetry using a second traveller, merchant staff and unrelated company. Attempt both redemption RPCs for a pilot voucher. | Pilot stock is absent from generic purchase paths. No private data appears. No pilot redemption, merchant debit, creator fee or payout is created. A control non-pilot offer still works. |
| S12 | English and zh-HK, narrow mobile and desktop. Exercise adoption → claim → disconnected reply → wallet recovery → presentation. | One clear action per state, correct branch and expiry, no clipping or lost locale. Evidence must use the real local handlers and persisted state. |

## Verification order

1. Confirm the worktree, baseline, local modifications and existing test failures. Follow [development setup](../../../DEVELOPMENT.md). Use Node 22 (at least 22.13.0), pnpm 11.6.0 and the root lockfile. Keep the source manifest current.
2. Start with failing tests in `apps/journeys/tests/`. Extend existing `walk-adoption.test.mjs`, `merchant-offers-api.test.mjs` and `trip-creation-recovery.test.mjs`. Add the voucher tests from Tasks 1–3. Check route validation, retry classification and owner-only UI with the offline suites.
3. Before database writes confirm ownership of a disposable local target. Follow the existing guards in `apps/journeys/scripts/verify-test-target.mjs`. Do not substitute guessed URLs, synthetic type files or another worktree's credentials. Check fresh migration replay and an upgrade. Run concurrency within an integration test using two distinct clients, with a common start barrier. Record real before/after counts.
4. Add `apps/journeys/tests/e2e/adopted-trip-voucher.spec.ts` covering the Sprint 1 subset. Extend it later for the two-till demo. A simulated lost response must occur after a confirmed local commit. Do not capture presentation codes in traces or images.
5. Use the following commands at the repository root as applicable. Run connected checks only on verified local fixtures. Keep generated database types and provenance receipts out of Git.

~~~sh
pnpm test:journeys
pnpm --filter @kinnso/journeys typecheck
pnpm --filter @kinnso/journeys lint
pnpm db:types
pnpm --filter web exec vitest run tests/db.r12-0-claim-offer.test.ts tests/db.r12-0-list-offers-for-creator.test.ts tests/db.r12-0-redeem-offer-claim.test.ts
pnpm test:integration
pnpm --filter @kinnso/journeys exec playwright test adopted-trip-voucher.spec.ts
pnpm typecheck
pnpm lint
pnpm build
~~~

For each S01–S12 case mark verified, failed, blocked or unrun. A skipped critical test leaves the corresponding acceptance decision open. Include any baseline failures and the scope of each rerun in the [handover](SPRINT_2_HANDOFF_TEMPLATE.md).
