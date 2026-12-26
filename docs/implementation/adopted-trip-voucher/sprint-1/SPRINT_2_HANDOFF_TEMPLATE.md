# Sprint 1 evidence and Sprint 2 handover

Copy this template into a separate implementation report. This blank form records no executed checks.

## Candidate

- Repository, branch, base SHA, implementation HEAD and handover SHA
- Uncommitted work, migration versions, fresh install and upgrade results
- Runtime versions, verified isolation evidence and ownership of test data
- Changes by Task 1, Task 2 and Task 3, including any contract deviations

## Acceptance record

Use one row per [acceptance case](ACCEPTANCE.md). Allowed outcomes are verified, failed, blocked and unrun. Give the command or reproduction, evidence and remaining action. Never include codes, credentials, raw private trip data or customer identities.

| Case | Outcome | Test and evidence | Owner and next action |
| --- | --- | --- | --- |
| S01 | Unrun | | |
| S02 | Unrun | | |
| S03 | Unrun | | |
| S04 | Unrun | | |
| S05 | Unrun | | |
| S06 | Unrun | | |
| S07 | Unrun | | |
| S08 | Unrun | | |
| S09 | Unrun | | |
| S10 | Unrun | | |
| S11 | Unrun | | |
| S12 | Unrun | | |

## Database and recovery evidence

Record actual values beside the expected values. Counts cover only the isolated pilot campaign. Keep all identifiers redacted.

| Scenario | Expected result | Observed |
| --- | --- | --- |
| One funded offer | HK$500 posted, HK$500 reserved, HK$0 free | |
| Two eligible adoptions | Two cohort records, zero claims before issuance | |
| Final-unit race | 19 → 20 issued, one new attribution, one winner | |
| Lost reply and second device | Same claim, no extra counter movement | |
| Code rotation | Exactly one current generation, no secret on replay | |
| Post-claim deletion | Owner wallet still resolves the original voucher | |
| Attempted pilot redemption | Zero redemptions, debits, settlements and payouts | |
| Legacy offer regression | Ordinary claim and redemption remain functional | |

## Decision and rollback

- List tested commands, pass/fail/skip counts, browser coverage, relevant unrelated failures and last retest.
- Record disabled-by-default controls and the result of stopping new issuance without losing wallet history. Preserve outstanding reserves and receipts. Do not drop tables or delete financial history.
- List review findings, remaining dependencies, local cleanup status and the owner of each unresolved exception.
- State whether Tasks 1–3 are ready for review. List the specific blockers if any. Record that no live release or payment is authorised.
- Hand Task 4 the approved source tuple, claim/receipt invariants, reserve rules and failure cases. The first future demonstration should show two tills recording a single visit, fee and debit, then a second visitor generating a second fee.
