# Commerce Stage 4: booking settlement and payout reconciliation

Apply `20261225180000_booking_settlement_reconciliation.sql` and `20261225181000_exclude_reversed_booking_earnings.sql` after [Stage 3](commerce-stage-3-reservation-expiry.md), before deploying the Web changes. Regenerate database types and run `node scripts/ensure-db-types.mjs`. Keep `BOOKING_LIVE=false`.

## Ops workflow

Open `/{locale}/admin/bookings/reconciliation` from **Bookings & Settlements** or **Creator Payouts**. The report includes booking, Checkout, PaymentIntent and recorded refund references; settlement status; and the merchant, creator and Kinnso commission legs. It shows missing settlements, missing payment evidence, unbalanced amounts and open exceptions instead of treating them as payable. A direct booking has no creator leg. Amounts use exact, same-currency minor units (for example, `12000` is HKD 120.00 or JPY 12,000).

Analysts and moderators can review and export. Only current Ops admins or owners can record evidence. The CSV downloads the current page (up to 50 bookings, one row per leg), with a row even if a settlement is missing. Use **Next page** to continue. It contains no guest or bank account details, but financial references are confidential; store exports in the approved finance workspace.

| Situation | Action |
| --- | --- |
| Booking confirmed but not completed | Do not pay yet. Confirm fulfilment through the normal booking completion flow. |
| External transfer or commission posting definitively failed | Record **failed** with the external attempt reference, exact amount/currency and reason. The leg remains pending and is marked for retry. An unknown result is not a failure: check the original reference before retrying elsewhere. |
| External retry succeeded | Record **paid or posted** with the new reference and actual amount/currency. This changes only that leg; the settlement becomes paid when all nonzero legs are recorded paid. Repeating the original evidence is a no-op. Do not create a new reference merely to get around a conflict. |
| Refund recorded before a leg was paid | That leg is not payable. No settlement history is deleted. |
| Refund recorded after a leg was paid | The report marks the leg **Recovery required**. Verify the refund and the original disbursement separately. After an actual full return or ledger reversal, record **recovered or reversed** against a new evidence reference. The original paid receipt stays visible. Partial recoveries require manual Finance review. |
| Legacy paid with no evidence reference, or a discrepancy | Investigate against the source statement. Do not mark it pending, retry blindly, or count another batch as proof. |

This workflow **records** off-platform evidence. It does not move money, initiate a refund, retry a transfer, or verify a bank statement. Namespace references by rail, for example `fps:reference` or `ledger:posting-id`. One reference can support one settlement leg only. If a bank transfer covers multiple legs, do not synthesize local receipt IDs; Finance must reconcile the grouped transfer separately. Existing creator payout batches are unallocated promises/records, including after they are marked paid. They are not linked automatically to booking legs and must not be used as a second instruction to pay the same commission. Journeys booking-request payments are a separate system.

## Operations limits and rollback

- The old booking “Mark all paid” action no longer has RPC permission. A previous Web build can still read bookings and handle callbacks after rollback, but should leave booking payout recording to the current Ops surface. Keep the migrated database and receipt evidence; do not restore the old permission to clear a queue.
- Refunds keep the original paid facts and the existing `disputed` settlement status. Current creator earnings exclude refunded and disputed booking commissions. The Ops ledger still shows which legs were previously paid and which need recovery.
- The refund reference is the application's recorded refund, not a fresh Stripe verification. Before hosted rollout, rehearse the selected transfer rail, pending and failed refunds, provider statement matching, grouped payments if needed, and a missed acknowledgement. Keep new payments off until Finance approves ownership, payout/recovery SLA, and escalation procedures.

## Local verification

`supabase/tests/booking_settlement_reconciliation.sql` is rollback-only and runs in connected CI. It checks role and table grants, exact currency and amounts (including JPY), cursor pagination, failure/retry/replay, refund recovery, creator earnings, and rollback when an audit write fails.

On 2026-12-25 the Web handler received two offline-signed Checkout events over local PostgREST on a disposable clone. Eight overlapping submissions for the same creator payout produced one immutable paid receipt and seven replays. The earlier failed attempt stayed in history. A seeded refund made unpaid legs not payable; paid legs required recovery. Recording one recovery kept the original paid reference intact. The CSV denied anonymous and merchant access, and an Ops analyst could download it but not record receipts. No Stripe API key, live Stripe call, or transfer was used.
