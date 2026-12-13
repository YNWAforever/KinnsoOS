# Journeys publisher pilot

**Offline rehearsal only. No domain has been approved.** All live URLs stay as they are. Keep the bundle private and never deploy, upload or submit it. This script has no activation path, network client or service credentials. It calls the existing [cutover builder](../../scripts/publisher_cutover.py) in memory and selects only exact imported article records. It does not read drafts, private guides, user accounts, live CMS data or new Journeys originals.

## Reproduce the review

Run from this worktree root with Python 3.11+ and a private local parent directory outside every checkout and web root. Use a new child on each export. Keep the parent access-restricted, especially on Windows. Use the current UTC date for a new review or the same explicit date for a replay. Without either directory option the script prints only the report.

```powershell
python -I -B scripts/publisher_pilot_test.py -v
if ($LASTEXITCODE -ne 0) { throw 'Tests failed' }
$day = '2026-12-14'
$out = Join-Path $env:LOCALAPPDATA ("publisher-pilot-" + [guid]::NewGuid())
python -I -B scripts/publisher_pilot.py --as-of $day --out $out
if ($LASTEXITCODE -ne 0) { throw 'Export failed' }
python -I -B scripts/publisher_pilot.py --as-of $day --verify $out
if ($LASTEXITCODE -ne 0) { throw 'Verification failed' }
$out
```

Replay uses the same checkout bytes, interpreter, date and exact process values of `KINNSO_ARCHIVE_WITHDRAWALS` and `KINNSO_AGENT_WITHDRAWALS`. A null digest means that variable was absent locally. Confirm current policy separately. No dotenv, production fetch or historic policy reconstruction occurs. The [full cutover runbook](publisher-cutover.md) covers the exact archive, copy, filter, alias, reserved identity, expiry and hold rules. Review exclusions there. An unresolved withdrawal scope, missing family member, held control, changed identity or a sample reaching 1% stops this rehearsal. Never replace failed rows opportunistically.

| Private file | Purpose |
| --- | --- |
| `report.json` | Written last. Includes inventory, exclusions, holdout counts, hosts, suggested waves and hashes of the cutover audit, map, pilot script, withdrawal inputs and four companion files. |
| `cohorts.json` | One pilot and one unchanged control record per locale match. Includes source IDs, exact URL and path, listing and expected copy titles, dates and the six starter labels. |
| `redirect-map.json` | Proposed one-hop 301 pairs for pilot URLs only. No wildcard, alias, host-wide rule or fallback. |
| `candidate-sitemap.xml` | Pilot destinations only. No inferred alternates, speculative modification dates or controls. |
| `monitor.csv` | Blank before/after worksheet for original, candidate and unchanged control. Work on a separate private copy. Empty cells mean unknown. |

Verification rebuilds and compares the entire file set byte for byte. Quarantine a mismatch and investigate. Save the report with the source revision and reviewer decision. A matching replay proves reproducibility only.

## Fixed sample and sequence

On 2026-12-14 with both withdrawal variables absent, 13,843 editions across 2,015 source IDs were eligible. The proposed 42 editions are 0.3034% of eligible URLs. The 13,801 eligible holdouts include 42 matched controls and 13,759 others. Excluded and unrelated URLs remain untouched too. These counts describe inventory, not measured traffic.

Each row below includes all seven locales on each side. Match within locale, category and country tag, with publication dates at most 21 days apart (observed maximum 18). The six pilot slugs cover two families per category. No slug can straddle waves, controls or categories. Only the original `zh-hk` edition changes spelling to `zh-HK` on Journeys. Keep `en`, `ja`, `ko`, `th`, `zh-cn` and `zh-tw` and every slug's case intact.

| Proposed wave | Family | Pilot ID | Unchanged ID | Starter editions |
| --- | --- | ---: | ---: | --- |
| 1 | Seoul destinations | 375 | 978 | — |
| 2 | Taipei destinations | 2389 | 2392 | — |
| 2 | Japan dining | 438 | 923 | Osaka FamilyMart, zh-HK |
| 2 | Thailand shopping | 228 | 1000 | Siam beauty, en |
| 3 | Japan dining | 304 | 388 | Ueno Seven, zh-HK and zh-tw |
| 3 | Japan shopping | 357 | 155 | Tokyo DAISO, zh-HK and zh-tw |

Start with seven destination URLs without a starter dependency. After separate review, add 21 across categories, then the last 14 with multi-edition starters. Only consider the next wave after 28 complete comparable days and sign-off. A future release must generate maps and discovery files for approved waves only. The rehearsal includes all three. The six starter matches come from `starters.json`. Their current availability, place links and guide creation flow need separate confirmation. Studio, starter actions and user-created guides are outside the move.

## Conditions before a separately approved switch

1. **Confirm the domain in writing.** The source is `https://www.kinnso.ai`. The rehearsal uses `https://kinnso-os.vercel.app` only. Keep `https://remix-kinnso-web.vercel.app` and other hosts unchanged. Record the exact final HTTPS origin, path ownership, TLS, old-host redirect control, Search Console properties, analytics and rollback owner. If the publisher origin is retained, reassess same-host serving and path differences first. Never redirect a URL to itself. Regenerate and re-review for the actual origin.
2. **Reconcile the live public edition set.** Before approval and again at switch time, compare current publisher canonicals and reciprocal translations with every pair. Check the active same-language copy, ID, digest, rights and nonempty body. With Newsroom enabled, reconcile the public release index and exact published edition with the source archive. A live imported revision may replace title, description, body or photo. Use the released version for parity, never a working revision. A missing overlay needs a confirmed active base. New non-imported publications have no legacy source and must stay out. Stop on unavailable data, ambiguous identity, stale publication, runtime withdrawal or a missing translation.
3. **Keep withdrawals authoritative.** A future implementation must re-evaluate holds, publication changes, deactivation and expiry before serving redirects, details, links, alternates or sitemap entries. Invalidate affected caches together. Suppress a withdrawn edition immediately on both sides, with no fallback to an older import. Pause the entire affected family and re-review the remaining live translations. Freeze or version releases during review and repeat on changes. An offline file cannot track those events.
4. **Make discovery consistent.** Current imported details retain publisher canonicals and `noindex, nofollow`. The discovery robots allowlist and sitemap do not enable these details. A future separately reviewed change must scope crawling and indexing to approved exact paths, align HTML and HTTP directives, self-canonicals, social URLs, structured data and internal links, and provide reciprocal hreflang including self for equivalent live translations. Verify direct 200 responses, language, H1, content, dates, media and links before any original redirects. Test controls and denied routes too. Keep all other policies unchanged.
5. **Rehearse routing and restoration.** Require one exact permanent hop to an indexable 200, no chains, loops, homepage substitutions or broad redirects. Retain the prior serving and discovery configuration. Plan to maintain successful redirects for at least a year. A partial move does not warrant a site-wide Change of Address. Refer to the existing Google guidance on [site moves](https://developers.google.com/search/docs/crawling-indexing/site-move-with-url-changes), [canonicals](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls), [localized versions](https://developers.google.com/search/docs/specialty/international/localized-versions) and [sitemaps](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap).

## Read-only comparison and rollback

Use authorized read-only Search Console, URL inspection, analytics and log exports separately. No measurements were collected. Capture 28 complete pre-wave days and matched weekdays after the wave, with consistent time zones and attribution. Record evidence references and reporting lag. Check status, hops, indexability, selected versus declared canonical, indexed coverage and bot 5xx rate immediately and daily for a week, then weekly. Segment by wave, pair and locale, then query, country and device where available.

For each matched edition, combine old and new clicks and impressions per period without counting overlapping property exports twice. Deduplicate organic sessions and conversions across hosts. Recompute CTR from totals and weight position by impressions. Compare control and pilot trends before moving. For additive metrics compare `(pilot after / pilot before) / (control after / control before) - 1`. Report CTR changes in percentage points. Keep missing, delayed or zero-denominator comparisons unknown. A small purposive sample cannot establish causality. Reassess controls with different traffic trends or editorial changes.

**Proposed stop rules require owner approval.** Stop immediately for a leaked withdrawal, affected control, wrong target or language, loop, missing translation, incorrect canonical or indexing directive. Roll back on a persistent failed destination across two checks five minutes apart. Freeze expansion on insufficient evidence. As a proposed performance trigger, roll back if combined clicks or organic conversions fall at least 20% relative to controls for two consecutive complete seven-day windows at an agreed minimum volume. Agree on that volume and baseline comparability before any switch.

Restore eligible originals and remove forward redirects in coordination. Restore the previous Journeys canonical, noindex, robots, sitemap, links and submissions where changed. Never add reverse redirects or revive held articles. Purge affected caches, recheck both hosts and controls, and log the decision. Cached permanent redirects and search reprocessing can delay recovery. Require fresh verification and approval before retrying.
