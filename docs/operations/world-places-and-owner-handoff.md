# Places Library and private business handoff

## Explore or start a guide

Open /en/places or /zh-HK/places from the homepage or Explore. Search by a landmark name, city or country, then narrow by region or category. The seven public locales use the existing account language mapping when a user enters the editor. Choosing a landmark opens the new guide editor with a suggestion. The creator still decides whether to add it. Choosing or changing a place stores a stable place ID alongside authored text. Detaching it keeps the writing.

The first set contains 180 landmarks across 71 city areas in 50 countries and territories. Each reference in `apps/journeys/lib/places/world-data.json` has a Wikidata entity and source revision. The data includes localized labels, coordinates and editorial city grouping, category and time zone. A place name can fall back to English. See [Wikidata licensing](https://www.wikidata.org/wiki/Wikidata:Licensing) and [Natural Earth map data](https://www.naturalearthdata.com/about/terms-of-use/). The outline map is illustrative. Check current admission rules, accessibility, dates and prices directly with the venue. No reviews, photographs, customer records or private offers enter the library.

- Validate with `node --experimental-strip-types scripts/world-place-import.mjs`. Add `--sql` to emit the additive transaction for review. Run the reviewed statement twice in an isolated database. Compare IDs, sources and counts before applying it once to the designated project. A conflicting ID or source should abort the import. The additive import also records trusted localized Place titles and city/country display labels; rerun the reviewed batches after applying the migration that adds those internal tables.
- Reads check active, approved identities against the public database on every request. To withdraw a place, deactivate its matching public place record. Preserve its ID for existing drafts. For changes to underlying facts, review the revision and reconcile the matching record explicitly. The importer never reactivates a withdrawal.
- GET `/api/places?locale=en&q=Paris&page=1&limit=12` provides public search. GET by `id` or comma-separated `ids` supports up to 40 IDs. `KINNSO_WORLD_PLACES_ENABLED=true` adds the library to the existing MCP and JSON catalogue place searches. Use the public Kinnso result URL as the draft reference and retain Wikidata attribution separately. Existing article review dates and withdrawal controls still apply.

## Send a private reference

1. In Kinnso, open Merchant → SMEassistant. Choose the current company and optionally a branch. Issue a one-time code. Treat it as private and use it within 15 minutes.
2. In SMEassistant, a verified owner opens Business → Integrations in a real workspace, enters the code, chooses a location and optionally selects a current confirmed offer. Check both the recipient and the exact fields in the preview. Approve this transfer only if authorized by both businesses.
3. The matching Kinnso owner can open the private reference, mark it reviewed or discard it. Check the inbox after an uncertain result before issuing a new code. A matching retry within the validity window cannot duplicate the receipt or restore discarded content. A changed destination or changed offer requires a fresh review.

Only the displayed location and business fields and, if chosen, offer text, terms, price, dates and revision cross products. Exclude customer or confidential personal information from free text. Sharing does not update the public profile, publish a promotion, create a booking, place an order or set up future synchronization. A received offer is a dated statement by the source owner. Check it again before relying on it.

Three active codes and ten issues per rolling day are allowed per owner. Up to 20 references remain available for 30 days. Discard clears the snapshot. Old snapshots become inaccessible after that window. Physical cleanup runs in bounded batches during subsequent use. No new scheduled job is required.

## Release and containment

- Run the rollback fixture `supabase/tests/sme_owner_handoff.sql` on isolated schema only. Check the private table's row security and lack of direct client access. Review the restricted grants for issuance, delivery, inbox and management. The additive migration creates the receiver disabled.
- Check SMEassistant Offers table, policies, runtime permissions and confirmation, currency, scope, expiry and approval tests before setting `OFFER_PROMOTIONS_ENABLED=true` in SMEassistant. It also enables the existing promotion drafting tools. Draft generation remains a separate user action under existing budgets and approval controls.
- Provision the same fresh 32 random bytes encoded as 64 lowercase hex characters in `KINNSO_SME_BRIDGE_SECRET` in the two production projects only. Use sensitive server settings. Never put the value, codes, hashes or signed messages in a ticket, URL or log.
- Stage and validate the Kinnso receiver, then enable `sme_owner_handoff` in the internal runtime flags. Verify the private routes deny unsigned or anonymous requests. Deliver the reviewed sender and confirm the existing Offers switch through its gated routes. Rehearse successful sends with isolated accounts and loopback endpoints only.
- To pause transfers, disable the receiver runtime flag first. For key rotation, keep it disabled until both products use the same replacement and have been redeployed. Owners retain review and discard access. To suspend offer creation, turn off the Offers switch in SMEassistant and redeploy. Leave existing records, bookings, payments, publishing controls, scan settings and scheduled-job ownership untouched.
