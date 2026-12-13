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
