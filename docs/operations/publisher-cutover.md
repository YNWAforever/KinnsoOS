# Journeys article cutover rehearsal

**Current decision — prepare offline only.** Keep Kinnso.ai and the legacy Remix site serving their existing URLs. The native Journeys article still names the original Kinnso.ai URL as canonical and retains `noindex, nofollow`. Leave the discovery sitemap, robots allowlist, routes, DNS, flags, verification files and redirects untouched. Never upload the rehearsal files or submit them to Search Console. This tool has no switch or deployment mode.

## Run from the worktree root

Use Python 3.11+ and the repository's Node version for the full comparison. The scripts use the standard library and checked-in metadata. No credentials, dependency installation, HTTP requests or database access are needed. The first two commands write nothing.

```powershell
python -I -B scripts/publisher_cutover_test.py -v
python -I -B scripts/publisher_cutover.py
```

For a private export, use an existing private parent outside the published checkout and web root. The final directory must be new. These commands use today's UTC policy date and verify the complete bundle against the same inputs.

```powershell
$day = [DateTime]::UtcNow.ToString('yyyy-MM-dd')
$out = Join-Path $env:LOCALAPPDATA ("publisher-review-" + [guid]::NewGuid())
python -I -B scripts/publisher_cutover.py --as-of $day --out $out
if ($LASTEXITCODE -ne 0) { throw 'Export failed' }
python -I -B scripts/publisher_cutover.py --as-of $day --verify $out
if ($LASTEXITCODE -ne 0) { throw 'Verification failed' }
$out
```

The tool reads only the current process values of `KINNSO_ARCHIVE_WITHDRAWALS` and `KINNSO_AGENT_WITHDRAWALS`. It never fetches production policy or loads a dotenv file. Obtain the approved current arrays before a release review. A null digest means the variable was absent locally. Confirm that absence with the owner. Use the same exact values and date for replay. A historical replay cannot authorize a later release.

## What the reviewer receives

| File | Review |
| --- | --- |
| `mapping.json` | One record per original canonical URL, sorted by URL. Compare source ID, authored edition, route locale, exact path, listing title, expected native title and publication date. |
| `exclusions.json` | Account for skipped rows by locale, category/slug and reason. Keep this file private, as it can identify withdrawn material. |
| `candidate-<locale>.xml` | One unpublished sitemap per nonempty locale. Each location uses the current Journeys origin and a mapped path. Publication dates do not establish last modification. No speculative alternates. |
| `audit.json` | UTC policy date, archive date, counts, blocked editions and SHA-256 digests of inputs, withdrawal values and generated files. Written last. Retain the audit separately with the revision, reviewers and decision. |

`--verify` rebuilds from local inputs and rejects missing, extra or changed files. If verification fails, quarantine the directory and investigate before making a fresh export. Verification establishes reproducibility. It cannot confirm active bodies, the current feed, rendered responses, indexing or ownership of a future host.

### Selection and failure rules

- Join `apps/journeys/lib/editorial/archive-data.json` to `copy-index.json` by exact edition and case-preserved category/slug. Require a positive safe integer source ID with a regions/tags pair in `filters.json`. An unmatched listing, unmatched copy or missing filter record stays out. No fallback language, inferred translation, listing alias or extra legacy host enters the map.
- The original URL is `https://www.kinnso.ai/{edition}/articles/{category}/{slug}`. The target is `/{locale}/articles/{category}/{slug}`. Only `zh-hk` changes to `zh-HK`. Keep `zh-tw`, `zh-cn`, `en`, `ja`, `ko` and `th` unchanged. The XML uses `https://kinnso-os.vercel.app` for rehearsal. A different final origin requires fresh review and regeneration.
- Apply the editorial title-language check and exact reviewed title substitutions in `starters.json`. Treat language heuristics as a screening step. A human must verify the actual translation, especially Hong Kong and Taiwan Chinese.
- Exclude ID 387 and reserved slug variants permanently. Apply `scripts/editorial-link-holds.json` case-insensitively by slug across categories in its original edition. Runtime archive entries such as `["dining/example:zh-HK"]` cover the key and its reviewed pair in `article-aliases.json`. Omit the locale for a global hold. Aliases never create extra URLs.
- Numeric pilot withdrawals such as `["1429:en"]` apply to the selected editions. The four pilot reviews expire at 00:00 UTC on 2027-01-12 under the current policy. An unresolvable numeric withdrawal suppresses its entire scope. A recognized place hold alone leaves article eligibility unchanged. Stop on blocked editions, malformed policy or an empty result.
- Identical repeated archive rows count once. Conflicting rows, case collisions, ambiguous alias pairs, duplicate object keys in the editorial manifests or conflicting source identities stop the build. Preserve the original evidence and correct upstream metadata through editorial review. Never pick a winner by order.

The 2026-12-14 snapshot has 13,843 same-language copies across 2,015 article IDs. It adds 173 reviewed editions to the first migration. Of the 649 original exceptions, 439 withdrawn translations, two empty records, seven previous exclusions and 28 editorial holds remain offline. Regenerate this report whenever a publication or hold changes.

### Photography and translations

The source ID and reviewed category and slug must both match before the reader uses a cover. The register in `apps/journeys/lib/editorial/photos.json` records the exact SHA-256, dimensions, creator, source and licence. The release contains 16 unmodified Wikimedia Commons thumbnails across 112 editions. The photo licence applies separately to each image. Recheck the linked source and attribution before replacing a file. The Koiwa storefront illustrates the DAISO article and is labelled as Koiwa. It is not a stop on the Ginza route.

The 68 reviewed title and source corrections in `scripts/editorial-repairs.json` require current sitemap coverage. Listing-based corrections also require the original listing hash and publication date. A duplicate exception is tied to the exact verified combination of sitemap dates. Changed evidence requires a new review. The other 105 repaired bodies already had usable catalogue metadata. The reader credits Journeys for translation work and preserves the source byline and dates. Weekly link refreshes do not rewrite stored bodies.

## Gates before any future switch

The current release prepares the move only. Before switching, confirm the final publishing origin with the owner and agree on the first group of URLs, monitoring thresholds and rollback plan. The following checks are recommended.

1. **Inventory and rights.** Rerun the full suite with Node present and no skipped comparison. Rebuild with current holds, resolve every unexpected exclusion and reconcile the latest authorized feed, publisher canonical inventory and active copy manifest against the map. Check rights, deletions, aliases and stale corrections. Verify each approved copy through the reader, including source ID, URL, checksum, title, date in UTC+8 and nonempty sanitized body. Keep private exports outside the repository. See [editorial refresh and withdrawal procedures](places-and-editorial-archive.md).
2. **Parity.** In an authorized isolated rehearsal, compare each original and destination with the manifest. Require a direct 200, matching subject and edition, approved visible H1 and HTML title, correct body language, HTML language tag, dates, author, links, images, structured data and social metadata. Review title overrides explicitly. Check all seven languages, mixed-case slugs, reviewed category moves and top search landing pages. Test held, missing and wrong-language routes as negative cases. Require zero wrong destinations, leaked holds or fallback bodies.
3. **Search readiness.** Verify both exact Search Console properties and preserve verification through rollback. Capture a private 28-day baseline of clicks, impressions, CTR and position by page, query, country and device. Join by mapped URL and locale. Record indexed pages, Google-selected canonicals, crawl errors, organic sessions and conversions. Check analytics attribution and consent across hosts. Agree on acceptable changes versus comparable weekdays and an unchanged cohort before proceeding.
4. **Reversibility.** Retain the previous routing, metadata, discovery policy, sitemaps, analytics and serving releases. Rehearse restoring them with current withdrawals reapplied. Confirm source capacity and an immediate stop procedure. Any evidence gap keeps the current sites live unchanged.

## Future rollout under separate approval

1. Start with a small signed-off cohort. Keep all other routes, languages and legacy properties unchanged. In the proposed release, align self-canonicals, internal links, structured data and social URLs on each final HTTPS destination. Enable crawling and indexing only for approved details. Verify HTML and HTTP robots directives together. Preserve restrictions on previews, private pages, filters and search. Include reciprocal language alternatives only for confirmed equivalent live translations, including self. Follow Google's [canonical guidance](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls) and [localized page guidance](https://developers.google.com/search/docs/specialty/international/localized-versions).
2. Confirm destination 200s and crawlability before switching traffic. Only a separately approved move may enable exact single-hop permanent 301 or 308 redirects from the mapped originals. Test every hop, case and locale. Reject chains, loops and broad category or homepage fallbacks. Leave unmatched originals serving normally and preserve withdrawals. Keep both infrastructures available. Google's [site move guidance](https://developers.google.com/search/docs/crawling-indexing/site-move-with-url-changes) recommends retaining successful redirects for at least a year.
3. Generate fresh production sitemaps from the approved, indexable cohort only. Check canonical consistency, exclusions, XML and [sitemap limits](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap). Reconcile old inventories for moved URLs only. Submit the approved production sitemap to the verified property. This partial migration does not authorize a site-wide Change of Address.
4. Check responses and logs immediately, then daily through the first week and weekly until stable. Inspect representative URLs in both properties, compare declared and selected canonicals, and track coverage, bot errors and combined old-plus-new search and conversion metrics against baseline. Allow for reporting lag. Expand only after a documented review of the agreed thresholds.

## Stop and roll back

Freeze expansion on a withdrawal leak, incorrect language or target, loops, wrong canonical or robots policy, sustained errors or a breached search or conversion threshold. Isolate withdrawn content immediately. Restore approved originals and remove corresponding forward redirects before restoring the previous Journeys canonical, noindex, robots, sitemap and internal-link behavior. Never create reverse redirect loops. Reapply every current hold, invalidate affected caches and restore prior sitemap submissions where changed. Recheck both hosts, negative cases, analytics and Search Console. Record the affected URLs, timing and evidence and require a fresh rehearsal and approval before retrying.
