# Discovery performance

Operations members can open [the private dashboard](https://kinnso-os.vercel.app/en/ops/discovery) or [探索成效](https://kinnso-os.vercel.app/zh-HK/ops/discovery). Choose 7, 28 or 90 calendar days. A window includes today in Hong Kong, which may be incomplete. The start date identifies the collection boundary. An empty window is not evidence that nobody visited. The report is private, served without caching and protected by both application and database access checks.

## Read the signals separately

- **Organic search**. Use [Search Console](https://search.google.com/search-console?resource_id=https%3A%2F%2Fkinnso-os.vercel.app%2F) for clicks, impressions, CTR, position and sitemap processing. Keep the original website property separate. Google Web totals include generative features. Compare the subset through [Search Analytics generative AI scope](https://developers.google.com/search/blog/2026/12/search-console-api-ai-platforms) without adding it to the total. Compare equal date ranges and use finalized Google data when available.
- **Referrals**. Search and assistant landings require opt-in and an identifiable source. Only selected same-page link clicks are counted. A click to create a guide, open an original article or enter booking does not establish that a person completed the action. Private journeys and subsequent sessions are not joined. Missing referrers, browser restrictions and users who do not opt in limit visibility. A referrer alone cannot exclude every paid click.
- **Automated visits**. Public page request counts use a small list of declared crawler and retrieval user agents. They can be spoofed. We count requests, not verified identities, successful reads, training usage or citations. Ignore ambiguous non-document probes, including generic wildcard requests without a positive document signal. This undercounts crawlers that do not advertise what type of document they accept.
- **Agent tools**. Public MCP initialization, tool listing and valid searches are distinct. Results measure deduplicated public references returned per request. The JSON catalogue can be used by non-AI clients. Client identity can be unknown. Neither a result nor an automated visit proves inclusion in a generated answer. Report empty, partial and unavailable results separately.
- **Content decisions**. Look for useful pages gaining organic clicks, requests and references. Compare impressions, CTR, page position and seasonality before attributing changes to editorial work. Recheck destinations with repeated empty searches without collecting their search terms.

## Release and privacy

Only aggregate dimensions and counts are stored in the discovery tables. No prompts, search terms, raw referrers, user-agent strings, addresses, account IDs, visitor IDs or session IDs are part of these new counters. The same-origin preference cookie lasts up to seven days. The discovery endpoint forwards only measurement preference cookies to the handler. Declining or withdrawing stops reporting. Global Privacy Control and Do Not Track are respected. These counters are independent from platform access logs.

The observer requires a production build, the canonical production domain, `KINNSO_DISCOVERY_METRICS_ENABLED=true` and the existing server-side Supabase credential. It queues a best-effort write after the response. Counters can undercount during an outage and do not retry uncertain writes. No third-party analytics script is added.

1. Check the SQL rollback fixture on disposable data and compare the private table grants, read restrictions and writer allowlists before applying the migration.
2. The database flag starts disabled. As database owner, call `select kinnso_internal.enable_discovery_metrics();` for the approved activation. It records the starting calendar day without sample traffic. Verify the private report still blocks anonymous and non-ops requests.
3. Mark monitoring requests with the HTTP header `X-Kinnso-QA: 1` to avoid adding test totals. Use disposable accounts and an isolated database for positive measurement tests.
4. Stop new collection by disabling the `discovery_metrics` runtime flag. Remove the production feature switch and redeploy to turn off the browser prompt and the dashboard. Preserve already-recorded aggregates. Reports are capped at 90 days and old rows are pruned incrementally on writes.

Never paste actual performance data or Google credentials into a public repository. Do not give a public site the authority to read Search Console or Analytics. Those sources stay in the connected private reports.

## Discovery wave reporting

Run one wave at a time across at most three owner-approved clusters. Record 28 complete baseline days before the first content change. Compare each target page with comparable unchanged controls, matching city profile, locale, intent and traffic where possible. Use equal-length windows and matched weekdays. Compare 28 complete post-change days with the 28-day baseline for the final decision. Use finalized Search Console data where available and call out reporting lag, low volume and incomplete windows.

- Use the Journeys Search Console property for target and control clicks, impressions, CTR and average position. Report Web totals and the generative AI scope separately. Web already includes generative features, so never add them together. Keep the legacy Kinnso.ai property separate. Record indexed eligible-page coverage, sitemap processing and canonical selection as available.
- Use existing private Operations discovery counters for declared crawler document requests, MCP initialization, tool listing and search activity, JSON catalogue activity, empty or partial searches by locale and kind, and returned references. Collect no prompts, search terms or new counters.
- Verify the fixed queries for each target locale through both MCP and the JSON catalogue. Record result locale, URLs and source attribution, withdrawal exclusion and empty, partial or unavailable behavior. Exclude verification traffic from production totals using the existing `X-Kinnso-QA: 1` header.
- Report each cluster’s answer, source, reviewed starter, eligible published-guide and destination/trip-match status separately from aggregate traffic. Record any published-guide supply gap. The first wave uses the approved starter-only fallback and records missing published-guide supply without publishing a seed guide or inventing an editorial identity.
- Record the discovery boundary at each readout, including the 415 sitemap paths, matching robots allowlist and blocking behavior, canonical and hreflang output, closed preview hosts, dormant signup, closed pilot, v2 tracking off and unchanged legacy sites. Flag regressions in source, locale, indexing, guide matching or agent results.
- Record conversion, retention and cross-session attribution as `NOT_MEASURED_V2_OFF`. Mark missing metrics `UNAVAILABLE` and never substitute zero. Request counts cannot establish rankings, citations, traveller use or causal effects.

Use the existing Monday 09:00 Hong Kong-time report for weekly readouts. Record cluster status, changes against controls, verification results, regressions and the next action, with a 14-day checkpoint and a decision after 28 complete comparison days. Keep private briefs, raw Search Console exports, weekly readouts and decisions in ignored private storage outside Git, source archives and public chat payloads.

The owner records one wave decision after reviewing the 28-day readout. Wait for that decision before starting another wave.

| Decision | Conditions and action |
| --- | --- |
| `CONTINUE` | All clusters preserve correctness and privacy boundaries and have a useful reviewed answer plus a guide outcome or explicit supply gap. At least two clusters show directional improvement relative to controls in search, agent retrieval or both. The owner may separately authorize another wave after a fresh brief. |
| `ITERATE` | Content is complete, with weak indexing, incomplete guide matching, missing agent results or mixed signals in one or more clusters. Fix the named gap and observe another measured window. |
| `STOP_REVERT` | A wrong locale or source attribution, a canonical or robots regression, a withdrawal leak, broken guide matching, an unsupported claim or a broken agent result appears. Stop the affected cluster, restore the previous reviewed content and keep the boundary closed. |
| `INCONCLUSIVE` | Low volume, reporting lag or missing evidence prevents reliable comparison. Defer expansion and repeat a measured window after resolving the named data gap. |

See the [approved discovery-to-guide loop design](../superpowers/specs/2026-12-17-discovery-guide-loop-design.md).
