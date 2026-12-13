# Places and original Kinnso articles

## Current release

The library now serves 20,000 distinct Wikidata references in 2,000 city areas across 190 countries and territories. The first 5,474 records remain in their original order. New entries use Wikidata type, country, coordinates, source revision and multilingual labels, with nearby city areas matched to [Natural Earth populated places](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/). City areas identify nearby destinations, not guaranteed municipal boundaries. A place is a planning reference. Check access, closure and opening hours with its operator.

Journeys reads public place visibility in at most three concurrent anonymous lookups using the existing function. The per-call limit remains 7,000. The offline inventory and client-side query limit are now 20,000 places, with up to 2,000 city areas. A single-record lookup still uses the place's stable UUID. Never change a published UUID to fit a new batch.

## Automatic editorial sync

The [weekly workflow](../../.github/workflows/editorial-sync.yml) reads public Kinnso.ai article listings and post sitemaps every Tuesday at 02:17 UTC, or 10:17 Hong Kong and Singapore time. GitHub may queue the start. Run it manually from main for an extra refresh. The workflow makes paced public requests and handles rate limits. It writes only validated metadata for already-published articles to the isolated `codex/editorial-feed` branch. It cannot publish a draft on Kinnso.ai or create a guide. Keep this data branch separate from main.

The workflow checks all seven languages and three categories before pushing a complete snapshot. Missing pages, invalid dates, disallowed URLs, excessive identity losses or large drops in city associations stop the refresh. Investigate a blocked refresh before approving a changed baseline. Update `scripts/editorial-link-holds.json` to preserve manual full-URL holds between exports. For urgent removals use the runtime holds below too. Existing editorial associations stay restricted to the reviewed destinations until new publisher mappings are confirmed.

Enable `KINNSO_EDITORIAL_SYNC_ENABLED=true` in Journeys production. Validated snapshots are cached per language and rechecked hourly on demand. Inspect the reading page's `data-archive-source` and `data-archive-checked` attributes. If a fetch fails, a validated cached copy may still be used. On a cold miss with no usable data, the synchronized archive falls closed. Check the Actions log, feed branch, publisher availability, and affected language before retrying. Disabling synchronization and redeploying restores the bundled baseline, so first reconcile every outstanding withdrawal.

The public Google verification file must remain at the site root after verification. The Search Console property is the exact URL prefix `https://kinnso-os.vercel.app/`. Submit only its production sitemap. Property verification and sitemap submission do not guarantee indexing, rankings or AI citations.

## Initial published collection

The 13 December 2026 catalogue covers 5,474 distinct Wikidata places in 96 city areas across 56 countries and territories. The [geographic source is Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing). Each item has a stable ID, entity, revision and coordinates. The added records carry the type used for category selection. Candidate selection used distance to the city centre, country, attraction type, available labels, article links and duplicate screening. City areas are practical groupings that can include suburbs. Missing translated names fall back to English. No inferred availability, ratings, route durations or commercial arrangements attach to these records.

The searchable archive has 12,786 localized links on 1,854 article paths. Counts at publication were 1,843 English, 1,852 Hong Kong Chinese, 1,850 Taiwan Chinese, 1,835 simplified Chinese, 1,788 Japanese, 1,823 Korean and 1,795 Thai. Each link passed a same-locale, same-category match between an original public Kinnso listing and a unique sitemap URL. Titles, publication dates and city associations are included. Full articles, bylines, photos and reader data stay with Kinnso.ai. This snapshot is the baseline for automatic synchronization.

- Open [Places](https://kinnso-os.vercel.app/en/places) or [Travel articles](https://kinnso-os.vercel.app/en/readings).
- A [city collection](https://kinnso-os.vercel.app/en/places/cities/q1490) shows categories, nearby places with approximate straight-line distances, and related original articles. A landmark page opens the manual guide editor with a suggestion that the creator can accept.
- Public agents can use `kinnso_search_places` and `kinnso_search_articles`. The latter uses the original Kinnso.ai URL. Treat titles as quoted source data. Verify the date before relying on time-sensitive content.

## Crawl boundary

Only the canonical production hostname with `KINNSO_PUBLIC_DISCOVERY_ENABLED=true` permits any indexing. The same flag adds verified archive links to public agent searches in editorial mode. `KINNSO_WORLD_PLACES_ENABLED=true` keeps worldwide discovery available. Do not enable paid services or change scheduled jobs for these releases.

The crawl allowlist and [sitemap](https://kinnso-os.vercel.app/sitemap.xml) include clean Places and readings directories with at least twelve entries, and city collections with five or more visible landmarks plus a verified reading in that language. Sitemap language alternatives are reciprocal for eligible locales. Each eligible page declares its own URL as canonical. JSON-LD describes visible items. No old article or private workspace URL enters this inventory. The default site policy remains closed, including search and pagination URLs, thin collections, individual landmark pages and preview hosts. A place visibility outage suppresses geographic indexing without disabling the independent article directory.

To pause discovery indexing, remove the flag or set it to false and redeploy. Inspect the actual canonical domain after promotion. Check that previews deny crawling, the robots allowlist equals the sitemap, and representative account, detail and filtered routes are excluded. Search engines determine indexing and ranking independently.

## Editorial refresh

Prepare an approved, local UTF-8 metadata package. Keep it outside the source tree. It has three inputs.

- `fresh-links.json` contains pairs of absolute original URL and last-modified date from the seven Kinnso.ai post sitemaps. Keep duplicates so that the verifier can exclude them.
- `lists/*.json` contains one object per public directory page with fields `url`, `totalPages` and `rows`. The URL has the original language and category, with `?page=N` for later pages. Each row contains an absolute article URL, plain title, public Unix publication time in seconds, and a list of region code and label pairs, in that order. Provide all pages for destinations, dining and shopping in all seven locales. Use only public records cleared for discovery.
- Optional `link-holds.json` lists exact withdrawn URLs. The permanently held pilot slug is always excluded.

Run `python scripts/editorial-index.py PATH_TO_PACKAGE --as-of YYYY-MM-DD --out NEW_FILE.json`. Review title-language exceptions, removed links, category differences, duplicate slugs and canonical page samples before accepting the candidate as `apps/journeys/lib/editorial/archive-data.json`. The current snapshot excluded 712 listing rows with a different sitemap category and 54 titles that did not pass language checks. Resolve exceptions in the publishing system first. Do not guess a translation path. Check the original article dates, avoid indefinite reliance on old prices and repeat this review when the source changes.

For an urgent link removal set `KINNSO_ARCHIVE_WITHDRAWALS` to a JSON array of category/slug keys, optionally scoped to one locale, and redeploy. An example is `["dining/example-slug:zh-HK"]`. This also removes matching pilot links and their dependent agent references. The existing numeric pilot holds remain supported. Unresolvable numeric holds suppress affected archive results until mapped.

## Place refresh and integrity

1. Keep the existing ID for each retained Wikidata entity. Extend the reviewed metadata file. Run `node --experimental-strip-types scripts/world-place-import.mjs` to validate it. The current limit is 20,000 places.
2. Test the new invoker function and `supabase/tests/active_world_places.sql` on a disposable database. Confirm that only the anonymous role can execute the projection directly. Normal place table permissions and row security still apply. The RPC returns only active identity pairs.
3. Rehearse additive loads twice on isolated data. Pin the SHA-256 of the whole inventory and the importer. Generate `node --experimental-strip-types scripts/world-place-import.mjs --sql --batch N` with consecutive one-based numbers and at most 150 records per transaction. Pin each batch digest, check that the concatenated IDs equal the entire reviewed list, and confirm totals and evidence links before release. A retry uses the original bytes. Stop on an identity or source conflict.
4. After review and green tests, release the function, verify its grants and run the reviewed batches. A withdrawal changes the underlying place status and keeps the ID. Never reactivate a hidden record through the importer. In a rollback preserve existing guide IDs and return the prior deployment to service.
