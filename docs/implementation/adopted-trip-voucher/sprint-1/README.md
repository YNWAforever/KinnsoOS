# Sprint 1 implementation plan · Adopted-trip voucher

**Deliverable** — A signed-in traveller adds a reviewed three-stop Hong Kong walk to a trip, claims the benefit attached to its café stop once and retrieves the same claim on another device. Two eligible travellers competing for the last voucher cannot both win. No redemption, debit or creator fee occurs in this sprint.

[Codex start prompt](CODEX_START.md) · [Full engineering plan](../../../superpowers/plans/2026-12-26-adopted-trip-voucher.md) · [Acceptance checks](ACCEPTANCE.md) · [Synthetic scenarios](scenarios.json) · [Sprint 2 handover template](SPRINT_2_HANDOFF_TEMPLATE.md) · [Pilot brief](KinnsoOS_Voucher_Pilot_Plan.pdf)

**Reference baseline** — [YNWAforever/KinnsoOS at 923f3f751](https://github.com/YNWAforever/KinnsoOS/commit/923f3f75178df5f8c2fb54ff86d6668772f8f98d). Use the actual development branch after reviewing any differences. This pack contains planning material and synthetic examples. No tests, participating merchants or release decisions are implied.

## Scope and sequence

Use **Tasks 1–3** of the full engineering plan. Its two-till demonstration needs Task 4 in Sprint 2. For Sprint 1 test that both tills are refused for these vouchers. The HK$25 fee and HK$500 reserve are examples for local fixtures. The two-week schedule is a planning assumption.

| Window | Owner | Work and evidence |
| --- | --- | --- |
| Days 1–2 | Platform + QA | Confirm baseline, local isolation and existing work. Build one shared fixture and write a failing last-unit race plus a lost-acknowledgement test. Record any unrelated baseline failures. |
| Days 2–5 | Platform + merchant | Task 1. Save a versioned draft, collect creator acceptance and Content Ops review, reserve the fee ceiling and activate only in the test target. Exclude pilot stock from generic claim and redemption paths. |
| Days 3–7 | Traveller + platform | Task 2. Preserve approved source identity in the existing adoption transaction. Confirm one eligible adoption per account per campaign and no credit from a save, manually copied stop, import or unreviewed source. |
| Days 6–9 | Traveller + platform | Task 3. Implement claim, readback, wallet and code rotation. Race two real database clients. Test both languages, account switching and a second device. |
| Day 10 | QA + engineering lead | Rehearse from a fresh isolated target and an upgrade. Verify transaction counts, visibility and disabled controls. Complete the evidence template and record any open blockers. |

The merchant and traveller views can proceed in parallel after the fixture is agreed. Use one owner for migration order and shared types. Do not start a competing implementation if work already exists.

## Binding decisions

1. **Publish** one offer for an approved creator in an active participant record on the same company's published coupon-affiliate mission. Bind the reviewed publication, exact version-local stop, stable walk stop, branch, benefit, fee, quota and dates. Require enforceable HKD funding. Invalidate both approvals if the draft changes. Protect the reserve from competing spend. Reservation leaves posted balance unchanged.
2. **Adopt** by extending `adopt_guide_to_trip`. Store the first eligible server-committed adoption with stock available. Do not consume stock yet. Keep the clock unchanged through edits or re-adoption. A withdrawn version blocks new claims. A legitimately issued voucher remains visible to its owner independently of the trip.
3. **Claim** only for the current account and approved occurrence. Recheck the campaign, immutable source, stock, rights, actor, reserve and time in one transaction. Persist claim, attribution, counter and idempotency receipt together. Use a unique adoption key plus actor and command identity. Same input and UUID recovers the original claim even after the last unit has gone. Changed input conflicts. A new UUID cannot issue a second voucher.
4. **Present** only from the private wallet. Rotate a short-lived code without allocating another claim. Store only a hash. Do not place a code in the generic redemption token field, public shares, export, logs, caches, analytics, MCP or screenshots. Keep API responses private and uncached. Recover an unknown outcome by reading the wallet before issuing any new request.
5. **Stay closed** by default. Guard the pilot in SQL and in Journeys. Block `claim_offer` and generic discovery for pilot inventory. Until Task 4 is implemented, deny pilot redemption through `redeem_offer_claim`, `redeem_kinnso_offer` and their shared internal writer, including branchless or owner access. Non-pilot paths must keep working.

## Interfaces for implementation

New interfaces below are proposals. Preserve the existing API result envelope, fresh actor checks and stable mutation UUIDs. Read `AGENTS.md`, `apps/journeys/AGENTS.md` and the installed Next.js guides before touching code.

| Surface | Input | Result |
| --- | --- | --- |
| Merchant offers, creator and Ops decisions | Owner draft, terms version, approval evidence, expected revision and UUID | Same-company mission and branch choices, approved binding and reserved HKD cents |
| `GET /api/trips/[id]/vouchers` | Owned trip | Qualifying copied stop IDs, display terms and availability, no code |
| `POST /api/trips/[id]/stops/[stopId]/claim` | Only `offerId` and `requestId` in body | `claimId`, `status` and `expiresAt`. Source, beneficiary, rate and branch come from stored records |
| `GET /api/vouchers` | Current account | Recoverable claim list independent of current trip contents |
| `POST /api/vouchers/[id]/present` | Only `requestId` in body | New display code and expiry once. Replay returns generation status without the secret |

## Done means

The checks in [ACCEPTANCE.md](ACCEPTANCE.md) pass with the required evidence, or the handover names the exact remaining gap. An eligible traveller recovers the original claim after an interrupted reply. No one can issue unit 21, claim through a legacy path, redeem a pilot code or observe another account's voucher. Production remains closed.

**Next boundary** — After independent review, Sprint 2 can connect the branch command to the existing visit settlement and budget debit triggers. Carry forward all outstanding reserves and do not add another fee writer. A separate release decision is required for any real-world pilot.
