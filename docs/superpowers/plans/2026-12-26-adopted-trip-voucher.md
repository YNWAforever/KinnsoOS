# KinnsoOS adopted-trip voucher implementation plan

**26 December 2026 · Proposed engineering scope · X1–X3**

**Goal** — A traveller adopts a trusted walk, claims a benefit at one stop and uses it at the named branch. The merchant sees a verified visit. The creator can trace the fee from that visit through review to a payment receipt. When a second traveller redeems, the same walk earns the creator another fee.

**First demo** — Use synthetic accounts. Lose the reply after claim, reopen on a different device, present a fresh code and submit it from two tills. Show one receipt, one creator fee and one merchant debit. Then redeem for a second traveller. The creator now has two separate pending fees. No money moves in the demo.

**Architecture** — Journeys owns the experience. Supabase owns eligibility, claim identity, redemption, accounting and role-scoped reads. Web retains its existing offers and earnings flows with pilot exclusions and matching totals. No new commerce service, checkout or scheduler.

**Stack and baseline** — Next.js 16.3.8, React 19, TypeScript, PostgreSQL/Supabase, Node 22 (at least 22.13.0), pnpm 11.6.0, Node test runner, Vitest and Playwright. Plan against [KinnsoOS main at 923f3f751](https://github.com/YNWAforever/KinnsoOS/commit/923f3f75178df5f8c2fb54ff86d6668772f8f98d). The open local main was `ac79ae669` with unrelated changes. Do not build from that mixed tree or overwrite it.

**Spec** — The 26 December KinnsoOS marketplace audit, sections 10 and 13–17, narrowed to the pilot below. All new names, dates relative to launch, limits and staffing are proposals. No merchant, rate, funding, release or payout is committed. The acceptance checks below remain unrun.

## 1. Pilot contract

| Decision | Implement for the first pilot |
| --- | --- |
| Inventory | One rights-cleared, published three-stop Hong Kong creator walk. One approved café stop, company, active branch, creator and merchant `coupon_affiliate` mission. One versioned offer. No purchase required. No change to editorial ranking. |
| Entitlement | Signed-in account adoption only. A save, guest import, public copy, ordinary check-in, campaign click, self-authored stop or district itinerary contributes no pilot credit. Exclude the creator, participating merchant team and test accounts from the field cohort. |
| Economics | One merchant-funded perk plus a positive flat HKD fee per valid redemption. Reserve 20 × the fee before activation. Budget the perk separately. One claim per traveller per campaign, max 20 issued, no recycling expired or reversed units. A claim earns HK$0. |
| Clock | Store instants in UTC, display Asia/Hong_Kong. Enrol for 14 days or until 30 distinct eligible adopters. Allow a full 14 days from each first eligible adoption for claiming and redeeming. Require at least 28 days of offer coverage from opening. Start is inclusive, end exclusive. A five-minute presentation code never extends voucher expiry. |
| Review | Count each traveller once per campaign. Freeze the first eligible adoption at commit, with then-available stock. An adoption reserves no unit. Show stockouts separately. Never drop earlier adopters when a stop is deleted or a cap is reached. |
| Repeat income | Every distinct qualifying redemption creates one earning. A second round requires a fresh campaign, current rights, new creator acceptance, budget and quota. Report paid visits per guide version, months with paid fees and paid rounds per creator. |

**Commercial decisions before enrolment** — Product names the support owner and agrees the benefit, venue, opening dates and stockout remedy. The merchant sets a maximum acceptable all-in cost per verified visitor. The creator and merchant accept the same terms version, sponsorship disclosure, fee, hold period, dispute deadline, due date and remedy for closure. Finance verifies funding, permitted evidence and the person authorised to record a transfer. Content Ops records reuse permissions, source, attribution, expiry and takedown contact for each asset. Privacy review sets retention and deletion rules for the minimum operational identifiers. Missing approval keeps the field pilot closed.

### What each person sees

| Surface | Main action | Observable result |
| --- | --- | --- |
| Guide detail | **Add to trip** / **加入行程** | Show author, last review, disclosed café benefit and ordered preview. Keep the selected version through sign-in. Ask for review if it changed. The walk remains useful without a claim. |
| Adopted stop | **Claim voucher** / **領取優惠券** | See branch, terms, stock and expiry. After success show **Show code** / **顯示兌換碼**. Recover under My vouchers even after editing or removing the stop. |
| Branch counter | **Confirm redemption** / **確認核銷** | Authorised clerk checks branch, benefit and code, then honours the perk once. Display receipt time and a clear already-used response on repeats. Offline or unknown means check the original request before retrying. |
| Creator | **View earnings** / **查看收入** | Guide version, eligible adopters, claims, verified visits, line amount, hold reason, due date, dispute action and payment reference. No traveller identity. |
| Merchant and Finance | **Review statement** / **核對結算單** | Costs and outstanding commitments by campaign, branch and creator, exceptions, export and sign-off. Finance sees settlement allocations and receipt matching. |

## 2. Execution order and ownership

Assume three engineers with QA, Content Ops, merchant operations and Finance support. Estimates are engineering person-days from the audit. X1–X3 total **38–55 person-days**. Allow three two-week sprints for delivery and verification, then a field window of up to four weeks plus the agreed settlement period. Re-estimate after the first working demo. External reviews, the broader N1–N5 stabilisation work and a repeat campaign are additional.

| Window | Responsible lead | Dependency and exit |
| --- | --- | --- |
| First two days | Platform + product | Pin baseline and behaviour fixtures. Identify one eligible synthetic guide, branch and participant. Write the failing two-traveller scenario. Content Ops begins the rights record in parallel. |
| Sprint 1 · X1 | Platform + traveller engineer | Tasks 1–3. Publish a funded test offer, preserve the adoption and recover a single claim. Merchant engineer prepares the branch flow against the same fixture. |
| Sprint 2 · X1 then X2 | Merchant + platform | Tasks 4–5. Two tills produce one visit, debit and pending fee. Demonstrate the second traveller’s fee, holds, adjustments and allocation controls. |
| Sprint 3 · X2 and X3 | Product engineer + Finance + QA | Tasks 6–7. Reconcile dashboards, export and manual receipt. Close a synthetic campaign, rehearse rollback and repeat with fresh terms. |
| Field trial | Pilot owner + branch lead | Only after the release checks in section 5. Review daily exceptions. Evaluate the first 30 matured adopters, close obligations and record the merchant's renewal decision. |

X1 covers adopted-stop claim through branch redemption (16–22 days). X2 covers creator evidence, review and payout linkage (12–18). X3 covers merchant reporting and campaign closure (10–15). Keep legacy host migration, paid bookings, automated transfers, multi-creator splits, paid posts, affiliate ingestion and AI recommendations outside this estimate.

## 3. Technical decisions

### Existing behaviour to preserve or correct

Paths below use `J/` for `apps/journeys/`, `W/` for `apps/web/` and migration timestamps for files in `supabase/migrations/`. Read these at the pinned revision before changing them.

| Evidence | Consequence |
| --- | --- |
| `J/lib/walks/published-walk.ts`, `J/app/api/trips/[id]/adopt/route.ts`, `20261101100300` | `adopt_guide_to_trip` copies version-local source IDs. Ordinary adopted stops lack a publication ID. Bind the exact source tuple to a reviewed publication. A stable walk stop and a version-local stop can differ. |
| `J/app/travel/MerchantOffersWorkspace.tsx`, `J/app/api/merchant/offers/route.ts` | The form starts with `missionId: null` and list projection omits the mission. Add selection and readback. The existing direct status update cannot safely authorise publication. |
| `20260821100000`, `20260821120100`, `W/lib/offers/actions.ts` | `claim_offer` accepts guide/profile attribution, counts active claims and returns a raw token once. The short-lived Web cookie cannot be the trip wallet. Prevent the generic path from claiming pilot stock. |
| `20261003204655`, `20260821100300`, `20260820100100` | `redeem_kinnso_offer` calls `kinnso_internal.redeem_offer`. The existing after-insert trigger creates a visit settlement, then a second trigger debits enforced budgets. Both can skip work under some conditions. Require the complete chain for the pilot. |
| `20261003220203`, `20261011004000`, `20261225181000` | Reconciliation, merchant insights and creator totals use different projections. A linked settlement can still be unpaid. A visit fee uses `paid_fee_amount`. Count it once and report by event time. |
| `20260816090000`, `20260816090200`, `20260816090300` | Generic payout batches lack per-fee allocations. Keep the unique pending batch per creator and currency. Do not use booking receipts, booking accruals or `/api/ops/payouts` to pay mission fees. |

### Minimum new records

Keep pilot-only relations in `kinnso_internal`. Public RPCs must authenticate afresh, check ownership or membership and expose narrow projections. Apply append-only, ordered migrations. Restrict generic reads and writes, including direct table grants and deletion cascades. Review row-level policies on existing claims and redemptions so merchant access cannot expose pilot traveller IDs, hashes or trip details.

| Proposed record | Invariant and purpose |
| --- | --- |
| `voucher_campaigns` | One immutable published binding per offer and mission. Company, active branch, reviewed publication, guide/version, version-local source stop, durable walk stop, creator, participant, terms version, benefit, evidence references, acceptance, fee minor units, currency, quota, funding reserve, enrolment/claim/redeem cutoffs, state and revision. Amendment after publication needs a new campaign. |
| `voucher_adoptions` | One eligible row per campaign and actor, first account adoption time, exact trip and copied stop IDs, approved binding and eligibility snapshot. A separate stockout count captures missed opportunities. Retain minimal history independently of the mutable trip under approved retention rules. |
| `claim_attribution` | Primary key `offer_claims.id`, unique adoption. Freeze source, beneficiary, branch, fee, currency, offer terms and expiry in the claim transaction. Store only opaque references to private records. Put mutable code generation and expiry in a separate presentation record. |
| `voucher_requests` | Unique actor + request UUID, operation, canonical input digest and non-secret result. Reuse existing trip and merchant request stores for their own commands. Changed input conflicts. No raw code in a receipt. |
| `voucher_adjustments`, `voucher_allocations`, `voucher_payment_receipts` | Append-only case-linked corrections, one active allocation per source + settlement + creator leg, one receipt per paid batch and unique external reference. Store payer evidence internally. Never count a batch as additional income. |

**State and money rules.** Pilot campaign states are draft → open → claims stopped → reconciling → closed. Closing enrolment only stops new cohort entries. A separate issue switch stops new claims. A distinct incident hold can suspend presentation and redemption with a visible remedy. Ordinary issue cutoff leaves active vouchers usable. Reuse claim states `active`, `redeemed` and `expired`. Derive displayed expiry from server time even without a sweep. Carry an independent financial outcome of pending, held, payable, paid or reversed. Keep original paid receipts when later recovery is required.

Use integer HKD cents for new fee calculations. Convert once to existing exact decimal HKD columns. With a synthetic fee of HK$25, reserve HK$500 at opening. After two visits, budget balance falls HK$50 and reserved funds fall to HK$450. Available funds equal balance less outstanding reserves. Protect them against every competing debit, enforcement change and budget withdrawal. Release unneeded reserves only when no issued or issuable liability remains. Never debit at both reservation and redemption.

## 4. Engineering work packages

Use a clean candidate based on the verified revision, or review the intervening diff before rebasing. Follow `AGENTS.md` and `apps/journeys/AGENTS.md`, including the installed Next.js route handler and data mutation guides. Keep one primary action per state. Introduce the default-off controls in Task 1 and test their independence in Task 7. For every task, add the failing test first, observe the expected failure, implement the smallest change and rerun the named suite. Keep each task independently reviewable and the live feature off. Filenames below describe proposed additions unless identified above as existing.

### Task 1 · Fund and approve one offer

**Owner** — Platform with merchant engineer. **Review risk** — A clerk can edit a shop note. A note alone cannot bind a creator fee.

- [ ] Add `contracts/marketplace/v1/adopted-trip-voucher.json` with fixture actors, state transitions, inputs and expected outcomes. Add `J/tests/voucher-offer.test.mjs` and `J/tests/integration/voucher-offer.test.mjs`. Start with an invalid branch, wrong creator, stale revision, missing rights, unenforced budget, competing spend and a generic direct update. Each must leave activation and funds unchanged.
- [ ] Add `supabase/migrations/20261226090000_voucher_campaigns.sql`. Implement `publish_trip_offer(offer_id, expected_revision, request_id)` returning campaign ID, revision, reserved amount and cutoffs. Lock and check the active owner, same-company published mission, active accepted participant, creator, approved walk via `get_kinnso_walk_publication`, exact source stop, current rights and branch. A mutable `walk_shop_stops` note, name match or position cannot establish the link.
- [ ] Add `save_trip_offer_draft(input, expected_revision, request_id)` for the company owner, `review_trip_offer(offer_id, expected_revision, evidence_ref, request_id)` for Content Ops and `accept_trip_offer(offer_id, terms_version, request_id)` for the bound creator. A draft amendment invalidates both approvals. Add a pilot option to `J/app/travel/MerchantOffersWorkspace.tsx`, `J/lib/merchants/offers.ts` and `J/app/api/merchant/offers/route.ts`. Return eligible mission/branch choices, terms and revision. Bind the creator and Ops commands to proposed `J/app/api/creator/vouchers/route.ts` and `J/app/api/ops/vouchers/route.ts`. Route pilot actions in `J/app/api/merchant/offers/[id]/status/route.ts` through the guarded command. Require explicit creator acceptance of the terms in `J/app/travel/CreatorMissionsWorkspace.tsx`. Refuse to convert offers with prior claims.
- [ ] In the same activation transaction, lock the enforced HKD budget, reserve cap × fee and constrain other spending against the free balance. Block generic updates, deletion or reclassification affecting live terms. Verify two activations competing for the last funds cannot both succeed. Verify legacy non-pilot publication still works.

### Task 2 · Capture eligibility at adoption

**Owner** — Traveller engineer with platform. **Review risk** — A revised guide, duplicate adoption or renamed stop changes attribution.

- [ ] Extend `J/tests/walk-adoption.test.mjs` and add `J/tests/integration/voucher-adoption.test.mjs`. Test sign-in resume, create-trip retry, re-adoption, personal edits, guide replacement, withdrawal, deletion, disabled analytics, self-referral, district import and spoofed guest source. Assert one cohort row after retry and no eligibility for untrusted input.
- [ ] Add `supabase/migrations/20261226093000_voucher_adoptions.sql`. Extend `adopt_guide_to_trip` within its existing transaction after copying the stop and before storing the receipt. Join `origin = 'adopted'`, `source_guide_id`, `source_guide_version`, `source_guide_stop_id` and `source_creator_id` to the approved binding. Check current publication, creator, campaign, window, stock and actor. Serialize stock observation with issuance. The first matching committed occurrence fixes time and credit. On re-adoption point to the original voucher or offer. If the original occurrence was removed, allow the same account to re-link only the identical, still-approved tuple while retaining the original eligibility clock, audit trail and one-claim key. Retry must return the original result.
- [ ] Keep ordinary adoptions working when no pilot applies. Under concurrent adoption and final issuance, record the order in which stock was observed. Stockout or ineligibility saves the trip without entitlement. Do not create a second trip writer. Re-read eligible stop IDs via proposed owner-only `GET /api/trips/[id]/vouchers`. Exclude codes, private notes and operational IDs from public share, export, local snapshots and MCP.
- [ ] Modify `J/app/travel/GuideWorkspace.tsx`, `J/lib/walks/WalkTripAdoption.tsx` and `J/app/travel/TripWorkspace.tsx`. Preserve locale, selected version and destination trip. Keep creation and adoption request IDs separate. Show a single benefit only at the qualifying copied stop. Verify a moved or renamed stop retains credit. A removed stop blocks claims until verified re-adoption, preserves the denominator and does not destroy an issued voucher.

### Task 3 · Claim once and recover the voucher

**Owner** — Platform + traveller engineer. **Review risk** — The last unit, a lost acknowledgement or a second device creates a second claim.

- [ ] Add `J/tests/voucher-wallet.test.mjs` and `J/tests/integration/voucher-claim.test.mjs`. Race two eligible travellers for unit 20. Drop the winner's reply after commit. Replay the same input, change the offer under the same UUID, sign in elsewhere, issue a new code, and try to claim again after redemption. Expect one claim, attribution row and counter increment. The losing traveller sees sold out.
- [ ] Add `supabase/migrations/20261226100000_voucher_claims.sql`. Extend the source constraint for `adopted_trip` and implement `claim_trip_offer(trip_id, stop_id, offer_id, request_id)`. Return `{claimId, status, expiresAt}` only. Check actor and receipt digest before new-claim eligibility. Lock campaign and offer, re-read owned stop, first adoption, live binding, version, participant, rights, issue cutoff, reserve and stock. Use request and uniqueness constraints, one immutable attribution per claim and one claim per eligible adoption. Commit count, claim, attribution and receipt together. Never accept creator, amount, branch or attribution from the client. Initialise the non-null `claim_token_hash` with a unique, undisclosed random placeholder and require an active presentation generation for redemption.
- [ ] Keep ordinary `claim_offer` and `list_offers_for_creator` from exposing pilot inventory as a generic offer. Update `W/lib/offers/actions.ts` to direct the traveller to the eligible Journeys flow. Direct RPC and table paths must enforce the same rule. Keep existing profile and guide checks for ordinary offers.
- [ ] Add `J/lib/vouchers/repository.ts`, `J/app/api/trips/[id]/stops/[stopId]/claim/route.ts`, `J/app/api/trips/[id]/vouchers/route.ts`, `J/app/api/vouchers/route.ts` and `J/app/api/vouchers/[id]/present/route.ts`. Use `apiContext`, bounded bodies, awaited route params and private no-store responses. Claim POST accepts only `{offerId, requestId}`. Wallet GET lists the actor's claims. Presentation POST takes `{requestId}`, locks an active claim and returns a short-lived display code and expiry. Store only its hash. Invalidate the previous code atomically, limit attempts and re-check expiry at the counter. A repeated presentation UUID returns its generation status without a secret. A lost code requires an explicit fresh presentation request. For counter entry, show an easy-to-read grouped code and accept pasted input. Use the same canonical form for lookup and request comparison.
- [ ] Add `J/app/travel/TripVoucherWallet.tsx` to the signed-in trip workspace and account trip list. Render available, awaiting confirmation, active, expired, redeemed, sold out, suspended and offline states. Reconcile via wallet after lost replies. Clear private in-memory data on actor change. No live codes in URLs, server logs, browser persistence, analytics, screenshots or traces. Verify two-device recovery after five minutes and expiry exactly at the cutoff.

### Task 4 · Confirm one branch visit and one fee

**Owner** — Merchant engineer + platform. **Review risk** — A replay shows success despite a missing commission or budget debit.

- [ ] Add `J/tests/integration/voucher-redemption.test.mjs`. Exercise two tills, same and distinct request IDs, wrong branch with a valid multi-branch clerk, revoked role, branchless owner, rotated code, expiry during presentation, insufficient funding and missing participant linkage. Verify that failed financial writes leave the voucher usable and all counters unchanged.
- [ ] Add `supabase/migrations/20261226103000_voucher_redemption.sql`. Reuse `redeem_kinnso_offer` and `kinnso_internal.redeem_offer`. For pilot claims require the exact non-null branch and current owner or assigned clerk, including for prior receipts. Deny branchless `redeem_offer_claim`. Recheck code generation, time, active state and incident hold under lock. Follow a consistent lock order across stop-claim, presentation, scan, adjustment and cutoff paths. Never lock all claims while holding an offer lock in the reverse order from redemption.
- [ ] Extend `create_settlement_on_offer_redemption` in place. Require the frozen participant, mission and positive fee. Write one `mission_settlements` row with `source='visit_redemption'`, `status='not_started'`, `creator_payout_status='pending'` and the exact HKD `paid_fee_amount`. Leave `creator_commission_amount` empty for this fee. Consume one unit of reserved funds in the same transaction and let `debit_merchant_budget_on_settlement` write the sole debit. Require both the linked settlement and the matching `settlement:<id>` entry before returning success. Any mismatch rolls back everything.
- [ ] Reuse `J/app/api/merchant/redeem/route.ts` and `J/app/travel/MerchantWorkspace.tsx` with `{code, branchId, requestId, amountSpent: null}`. Make the branch and perk explicit before confirmation. A transport exception returns retryable `UNAVAILABLE`. Malformed input returns `INVALID`. Reuse the original mutation UUID after an unknown response. One authorised replay returns the same receipt, a second till sees already used, and a revoked clerk gets no receipt.
- [ ] Rerun `J/tests/integration/merchant-branches.test.mjs` and legacy offer tests. Demonstrate one redemption without optional telemetry and at most one permitted analytics event with consent. A second eligible visitor creates a distinct settlement for the same creator. **This is the first engineering demo.**

### Task 5 · Review, allocate and reconcile fees

**Owner** — Platform + Finance. **Review risk** — A batch promise is displayed as income or a disputed item is paid twice.

- [ ] Add `J/tests/integration/voucher-finance.test.mjs`. Include two fees, one dispute, duplicate invoice reference, cancelled batch, mismatched creator/currency, receipt amount mismatch, concurrent allocation and pre-/post-payment reversal. Assert held lines are never allocatable. Preserve old booking and mission totals.
- [ ] Add `supabase/migrations/20261226110000_voucher_finance.sql`. Provide `review_visit_fee(settlement_id, decision, reason, expected_revision, request_id)` for authorised review and an owner-scoped dispute path for the creator. Require the agreed hold to end and all cases to be resolved before allocation. Case closure alone never marks a fee paid.
- [ ] Implement `allocate_visit_fees(settlement_ids, request_id)` for one beneficiary and currency. Lock in ID order and attach approved legs to a dedicated, explicitly typed `creator_payout_batches` row. Reject any unresolved existing generic promise for that creator/currency. Preserve the one-pending-batch constraint. Reuse the same allocation check on cancellation and generic admin paths, including `admin_create_payout_batch`, `admin_mark_payout_paid` and `admin_set_settlement_status`. Prevent standalone edits of pilot lines and overlapping unallocated promises. A cancelled batch releases allocations with history.
- [ ] Require a named platform Finance approver. A merchant finance seat grants no transfer authority. Implement Finance-only `record_visit_receipt(batch_id, external_ref, amount_minor, currency, paid_at, request_id)`. Recheck holds and exact allocation sum, beneficiary and evidence. In one transaction append the receipt, mark the batch and its source legs paid once. Keep creator dispute submission in `J/app/api/creator/vouchers/route.ts`. Use a separate guarded `J/app/api/reconciliation/vouchers/route.ts` and `J/app/travel/FinanceWorkspace.tsx`. Preserve existing case review behaviour. This command records evidence of an independently authorised transfer. It cannot initiate one.
- [ ] For an unpaid reversal cancel any pending allocation, append one full linked adjustment and one matching budget credit of kind `adjust` with a unique reversal reference. Keep the historical visit, exclude it from net outcomes, and never restore quota. After payment preserve the receipt and open a recovery case. Resolve explicitly with evidence or an approved write-off before closure. Never silently subtract from a future creator payment.

### Task 6 · Produce one statement across four views

**Owner** — Product engineer with Finance and merchant operations.

- [ ] Extend `J/tests/integration/merchant-insights.test.mjs`, `J/tests/integration/finance-reconciliation.test.mjs`, `J/tests/creator-performance.test.mjs` and `W/tests/mission.earnings-summary.test.ts`. Add an older campaign redeemed today, one duplicate scan, a visit just outside the period, an unknown historical source and a reversal. Require exact dashboard, CSV and fee agreement across midnight in Hong Kong.
- [ ] Add `supabase/migrations/20261226113000_voucher_reporting.sql`. Define one private source keyed by claim, redemption, settlement and adjustment IDs. Aggregate by each event's timestamp over half-open intervals. Preserve campaign and adoption cohort as independent dimensions. Redemptions in an old campaign still belong in today's event report. Include coverage, as-of time, original and net counts. Show zero only for covered periods. Suppress sparse behavioural breakdowns without concealing amounts owed.
- [ ] Extend `get_kinnso_merchant_insights`, `get_kinnso_merchant_workspace`, `J/lib/merchants/insights.ts`, `J/app/api/merchant/insights/route.ts` and `J/app/travel/MerchantInsights.tsx`. Show issued, outstanding, expired, gross and net visits, fee exposure and cost by company, campaign, creator and branch. Enforce permissions on both screen and CSV. Never return the traveller, private stop or presentation code.
- [ ] Align `kinnso_creator_guide_performance`, `get_kinnso_creator_earnings`, `creator_earnings_summary` and `kinnso_internal.finance_rows` with the same financial rules. Update `J/app/travel/CreatorPerformance.tsx`, `J/app/travel/CreatorEarningsWorkspace.tsx`, `J/lib/finance/contracts.ts`, `W/lib/missions/earnings-summary.ts` and `W/components/kinnso/pages/StudioEarningsView.tsx`. Distinguish pending, held, payable, paid, reversed and unknown. Show due dates and the dispute route. Preserve booking exclusions. Never add payout amounts to the original earned amount.
- [ ] Implement `stop_trip_claims`, `close_trip_campaign` and `clone_trip_campaign` through `apply_kinnso_merchant_campaign_command`, `J/lib/merchants/campaigns.ts`, `J/app/api/merchant/campaigns/route.ts` and `J/app/travel/MerchantCampaigns.tsx`. Each takes campaign ID, expected revision and request UUID. Keep application close independent. Closure requires zero open claims, submissions, holds, unmatched fees, residual reserves or unresolved adjustments, plus statements approved by merchant and Finance. Clone to an unapproved draft with fresh IDs and no inherited rights, participant approval, stock or funds.

### Task 7 · Rehearse, inspect and decide

**Owner** — QA + release lead.

- [ ] Add `J/tests/e2e/adopted-trip-voucher.spec.ts`. Use the real handlers and a verified disposable database. Cover English and zh-HK on mobile and desktop. Use separate traveller, second traveller, creator, owner, assigned clerk, unrelated merchant, Ops and Finance actors. Verify reloads, account switch, code rotation, staff removal, ordinary cutoff, hold and recovery. Compare with `u01-guide-import.spec.ts`, `u04-merchant.spec.ts` and `u10-merchant-insights.spec.ts`. Mock-only browser results do not establish connected acceptance.
- [ ] Rehearse the default-off pilot controls for enrolment, claims, emergency redemption suspension and receipt recording in the database and `J/lib/contracts/capabilities.ts`. Exercise independent failures and a previous-build rollback. Keep wallet history, support and corrective records available. Update `J/scripts/source-manifest.json`, regenerate `packages/db` types and verify source packaging.
- [ ] Produce `docs/operations/adopted-trip-voucher-rehearsal.md` with the clean SHA, ordered migrations, generated type provenance, test counts, redacted proof IDs, mismatches, rollback owner and actual restore result. Record synthetic, staging and field outcomes separately. Unrun checks stay unverified.

## 5. Verification and rollout

**Suggested commands from the clean candidate root.** First verify the worktree, installed versions, target identity and local fixture ownership with `apps/journeys/scripts/verify-test-target.mjs` and the repository's isolated setup. Only after the target is confirmed, apply the new migrations to a fresh disposable database and separately test an upgrade. Make both applications resolve to that target. No shared reset or production credentials. These commands are for the future implementation.

~~~powershell
pnpm db:types
pnpm test:journeys
pnpm --filter web exec vitest run tests/db.r12-0-claim-offer.test.ts tests/db.r12-0-settlement-on-redemption.test.ts tests/db.creator-earnings-summary.test.ts tests/mission.earnings-summary.test.ts tests/mission.earnings-reducer-parity.test.ts
pnpm test:integration
pnpm --filter @kinnso/journeys exec playwright test adopted-trip-voucher.spec.ts
pnpm --filter @kinnso/journeys typecheck
pnpm --filter web typecheck
pnpm --filter @kinnso/journeys lint
pnpm --filter web lint
pnpm --filter @kinnso/journeys build
pnpm --filter web build
~~~

Use `pnpm test:journeys` for each new Node test and `pnpm test:integration` for each SQL-backed test. The latter verifies the target and serialises test files. Exercise concurrency within a file. Run the browser suite with a verified local configuration, then repeat the connected scenario against the release candidate build. Require zero failed or skipped critical cases. Review and package each isolated change without staging unrelated work.

### Acceptance trace with a synthetic HK$25 fee

| Observation | Expected cumulative result |
| --- | --- |
| A adopts twice, B once | Two distinct eligible adopters. Zero fees. HK$500 reserved. |
| A claims and loses the reply, then rotates the code | One issued, one active, no debit. Old code fails. |
| Two authorised tills confirm A | One redemption, one HK$25 pending fee, one HK$25 debit. HK$475 still reserved. |
| B claims and redeems | Two redemptions, two fees, HK$50 debited. HK$450 reserved until unused exposure is released. |
| B disputes, A clears review | HK$25 held and HK$25 payable. Only A's visit fee can enter the creator's first batch. |
| Finance records the first HK$25 receipt | HK$25 paid, HK$25 held. Replay changes nothing. No third earning from the batch. |
| B's fee is reversed before payment | One net visit, HK$25 net debit, HK$25 paid. Two gross receipts remain. Close issuance, release remaining exposure and resolve all cases before close. |
| Same creator, new round | Require new approval. A qualifying visit and a second matched payment in the new round establish repeat paid income. |

### Release boundaries

1. **Local proof.** Pass the trace, concurrent last-slot and scan/reissue races, direct RPC restrictions, funding contention, private-data checks, fresh install, upgrade and restore. Inspect both builds and the source package. Any integrity failure keeps issuance closed.
2. **Limited release review.** Recheck current SHA, migrations, target isolation, per-host capabilities, owner recovery and revoke paths, content clearances and signed terms. Obtain separate approval for hosted verification and the field pilot. Run a physical-device counter rehearsal and demonstrate the fallback remedy. No change of legacy host, booking configuration or job ownership. Booking Stage 11 remains a separate decision.
3. **Operate daily.** Merchant lead compares branch receipts with perks honoured. Finance reconciles the claim, redemption, fee, budget debit, adjustment and allocation IDs. Ops owns exceptions and support. Pause issuance immediately on wrong attribution, duplicate obligation, excess exposure, unauthorised access, rights withdrawal or unexplained differences. Preserve evidence. If redemption itself is unsafe, suspend it separately and honour the agreed remedy. Resume only after repair and a clean replay.
4. **Close and repeat.** Produce the event-period statement and a separate matured-cohort decision. A new offer cannot inherit a previous creator's acceptance. Record actual payment date and the merchant's renewal decision.

## 6. Pilot scorecard

| Question | Definition and decision |
| --- | --- |
| Did trusted content lead to a visit? | Primary rate = distinct eligible adopters with a matching non-reversed branch redemption in the 14 days from first adoption, divided by distinct eligible adopters with a full 14 days observed. Use the same matured cohort on both sides, one traveller per campaign. Report the as-of date, stockouts, late reversals and exclusions. |
| Where did people stop? | Compare eligible adopters → distinct claimants → verified visitors. Report time to reopen a voucher, expired claims, failed counter attempts and reason. Label opt-in guide views separately. A manual check-in contributes no verified visit. |
| Did the merchant get value? | Show actual net creator fees, perk cost and other agreed campaign costs divided by distinct net visitors. Compare the result with the merchant’s agreed ceiling. Show “unavailable” for missing costs or zero visitors. A confirmed visit is evidence of a visit. Only reconciled purchases establish sales. A lift claim needs a separate comparison design. |
| Did the creator earn again? | Show net earned, held, overdue and receipt-backed paid HKD separately. Report paid-on-time amount over amount due, paid visits per guide and distinct paid rounds per creator. Two fees in one round demonstrate repeat accrual. A second paid campaign tests recurring income. |
| Expand, iterate or stop? | The proposed threshold is at least **5 of 30** matured eligible adopters (16.7%), exact reconciliation, all due payments on time, zero duplicate or unresolved obligations, and merchant renewal intent. If all pass, repeat at the same branch with fresh terms before expanding to another. If stock runs out before 30, report the smaller sample and rerun. Low reach calls for distribution work, low claims for clearer placement, low redemption for a counter and perk review. Integrity failures override conversion. |

**Start here** — Assign Task 1 and the failing two-traveller fixture first. Use that fixture as the contract for the wallet, merchant counter and Finance views. Do not enrol real people or move funds from this plan alone.
