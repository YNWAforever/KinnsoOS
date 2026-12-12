# Places and original Kinnso articles

## Published collection

The 13 December 2026 catalogue covers 5,474 distinct Wikidata places in 96 city areas across 56 countries and territories. The [geographic source is Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing). Each item has a stable ID, entity, revision and coordinates. The added records carry the type used for category selection. Candidate selection used distance to the city centre, country, attraction type, available labels, article links and duplicate screening. City areas are practical groupings that can include suburbs. Missing translated names fall back to English. No inferred availability, ratings, route durations or commercial arrangements attach to these records.

The searchable archive has 12,786 localized links on 1,854 article paths. Counts at publication were 1,843 English, 1,852 Hong Kong Chinese, 1,850 Taiwan Chinese, 1,835 simplified Chinese, 1,788 Japanese, 1,823 Korean and 1,795 Thai. Each link passed a same-locale, same-category match between an original public Kinnso listing and a unique sitemap URL. Titles, publication dates and city associations are included. Full articles, bylines, photos and reader data stay with Kinnso.ai. The release is a reviewed snapshot and does not schedule background synchronization.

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

1. Keep the existing ID for each retained Wikidata entity. Extend the reviewed metadata file. Run `node --experimental-strip-types scripts/world-place-import.mjs` to validate it. The maximum size for this implementation is 7,000 places.
2. Test the new invoker function and `supabase/tests/active_world_places.sql` on a disposable database. Confirm that only the anonymous role can execute the projection directly. Normal place table permissions and row security still apply. The RPC returns only active identity pairs.
3. Rehearse additive loads twice on isolated data. Pin the SHA-256 of the whole inventory and the importer. Generate `node --experimental-strip-types scripts/world-place-import.mjs --sql --batch N` with consecutive one-based numbers and at most 150 records per transaction. Pin each batch digest, check that the concatenated IDs equal the entire reviewed list, and confirm totals and evidence links before release. A retry uses the original bytes. Stop on an identity or source conflict.
4. After review and green tests, release the function, verify its grants and run the reviewed batches. A withdrawal changes the underlying place status and keeps the ID. Never reactivate a hidden record through the importer. In a rollback preserve existing guide IDs and return the prior deployment to service.
