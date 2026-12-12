# Agent-ready Picks release operations

## Public search and portable skills

Use the approved Journeys origin. The public catalogue serves
[seven locales](../../apps/journeys/lib/seo/public-language.ts). Connect your AI
is available at `/en/connect-ai` and `/zh-HK/connect-ai`.

- `POST /mcp` is the public, stateless Streamable HTTP JSON-RPC endpoint.
  Initialize, list tools, then call `kinnso_search_guides`, `kinnso_search_articles`
  or `kinnso_search_places`. GET returns 405. Public search needs no credentials.
- `GET /api/agent-catalog` is the read-only JSON equivalent. Set `kind` to
  `guides`, `articles` or `places`. It accepts `locale`, `q` and `limit` (1–10).
  Results include their language, attribution and source URL. Coverage can be
  `ready`, `partial` or `unavailable`. The JSON route returns 503 for unavailable.
- `/api/mcp` remains the separate, cookie-authenticated conversation service.

Use Download on Connect your AI or open the two version 1.1.0 skill URLs on the
Journeys origin, `/skills/kinnso-trip/SKILL.md` and `/skills/kinnso-guide/SKILL.md`.
Check `metadata.version`. Copy the reviewed instructions or install the
`SKILL.md` in a trusted client's skills folder under its published name. Keep
connection keys out of these instruction files.

With `$JourneysOrigin` set to the approved, isolated fixture origin, run these queries.

```powershell
Invoke-RestMethod "$JourneysOrigin/api/agent-catalog?kind=places&locale=en&q=Taipei&limit=5"
Invoke-RestMethod "$JourneysOrigin/api/agent-catalog?kind=articles&locale=zh-HK&q=M%2B&limit=5"
```

Example prompts are “Find Taipei ideas from public Kinnso sources and show me
a trip draft to review” and 「請用 Kinnso 的公開資料，寫一份西九文化區的行程草稿給我審閱。」

## Private proposal delivery

An owner can import a UTF-8 JSON file in Connect your AI, including when
delivery is unavailable. Use the matching skill's schema version `1` and
`trip` or `guide` example. Preview the complete draft and verify its sources
before proceeding. Guide intake and Studio handoff require the owner's
current creator role.

After explicit consent, the signed-in owner can issue a revocable 24-hour
write-only key scoped to one kind, trip or guide. Use one key per task scope.
The key is shown once. Enter it only in a trusted client's private
`Authorization: Bearer` header settings for `POST /mcp/inbox`. The owner-entered
label helps the owner recognize the client. The integration uses no OAuth,
verified client identity claim or browser-cookie authorization for agents.
Keep keys, cookies, exports, private draft text and identifiers out of
prompts, URLs and logs.

Every inbox MCP request requires a valid Bearer key. The only tool is
`kinnso_submit_draft({requestId: UUID, draft: AgentDraft})`. It returns a
receipt ID for owner review. After a timeout, retry with the original valid
key, the same request ID and identical draft contents. A changed draft with
the same key and request ID conflicts. A revoked or expired key cannot
retrieve the receipt. If a replacement is needed, have the owner check the
inbox before resubmitting with another grant. A replacement grant can create
a second draft even with the same request ID. The scope permits proposal
delivery only.
Booking, spending and publishing require separate user actions. Owner
listing, connect, revoke and discard use `/api/agent-connections` with the
signed-in session and `X-Kinnso-Intent-Actor`. Writes require the same origin.

## Activation, disable and rollback

Complete isolated verification and confirm the approved rollout scope before
enabling external account access or importing content in production.

1. Keep the branch deployment holds in place. Apply
   [the inbox migration](../../supabase/migrations/20261212130000_agent_proposal_inbox.sql)
   only in the authorized environment. It seeds the private `agent_delivery`
   switch off. Verify it with the read-only SQL below.
2. Use the approved backend configuration. `KINNSO_SUPABASE_URL` must match
   `KINNSO_APPROVED_SUPABASE_ORIGIN` and `KINNSO_LEGACY_AUTH_ORIGIN`. The server
   needs `KINNSO_SUPABASE_PUBLISHABLE_KEY` and either `KINNSO_SUPABASE_SECRET_KEY`
   or `KINNSO_SUPABASE_SERVICE_ROLE_KEY`. Use the environment's secret store.
   Set `KINNSO_SITE_URL` to the exact browser origin used for rehearsal.
   Match the scheme, host and port shown by `window.location.origin`.
   Set `KINNSO_AGENT_DELIVERY_ENABLED=true` on the authorized deployment, then
   enable the private SQL switch and read it back. Both gates are required
   for issuance and delivery. A missing switch row denies intake.
3. Verify public search and JSON import in English and Hong Kong Chinese with
   delivery off. With both gates on, verify a signed-in owner write from that
   browser and public and private MCP requests with the matching `Origin`
   header. Use two isolated fixture owners. Issue a
   trip key, deliver and retry with that key and the same request ID and
   draft. Confirm one draft and the same receipt, confirm the other owner
   cannot see it, then revoke the key and retry.
   Also verify a guide requires the creator role, missing configuration
   denies intake and `/api/mcp` still requires its internal session.
4. To disable or roll back, turn the SQL switch off first, then remove or
   turn off the deployment gate in the active app configuration. Verify
   issuance and delivery stop. With the schema available, owners can still
   list, revoke and discard. Keep the schema for those controls. Revoke
   affected unexpired keys before re-enabling, since disabling the switches
   leaves grants in place. Use the reviewed app revision for any authorized
   rollback and verify both gates again.

```sql
select enabled from kinnso_internal.runtime_flags where flag = 'agent_delivery';

-- Run only when activation has been authorized.
update kinnso_internal.runtime_flags set enabled = true
where flag = 'agent_delivery' returning enabled;

-- Disable intake.
update kinnso_internal.runtime_flags set enabled = false
where flag = 'agent_delivery' returning enabled;
```

## Editorial sources, mirror and withdrawals

Launch in `KINNSO_AGENT_REFERENCE_MODE=editorial`, the default. The production
mirror has no articles at launch. Editorial results use reviewed Kinnso links
and original short descriptions. Guides use the existing public guide reader.

The pilot includes 1429 (West Kowloon), 2585 (budget Taipei), 584 (Maokong
Gondola) and 1571 (Maokong itinerary). Taipei 101 #387 stays on hold in every
locale because its translations are soft-deleted in the authoritative source.
The review expires at `2027-01-12T00:00:00Z`. Before renewal, check each original
locale URL against its Laravel ID, localized public path, publication window,
withdrawal status and rights. Update the
[editorial snapshot](../../apps/journeys/lib/agent-connect/references.ts) after
review. To withdraw a reference, set `KINNSO_AGENT_WITHDRAWALS` to a JSON array
of string article IDs, place IDs or locale-scoped keys, for example
`["1429:zh-hk","584","maokong-gondola:en"]`. Apply the updated runtime
environment to the active deployment. If the deployment keeps its original
environment, restart or redeploy the reviewed revision with the updated
setting and confirm it serves the Journeys origin. An article hold also
removes its dependent places. Query the affected locales at the serving
origin through both public transports, `POST /mcp` and `GET /api/agent-catalog`.
Confirm the withdrawn references and any dependent places are absent from
successful searches. Invalid hold configuration makes article and place
search unavailable.

From the repository root, run the offline readiness check on an approved
authoritative Laravel export with the installed workspace dependencies. Supply
`legacyTimezone`, `cdnBase` and `bundles` in the
[LegacyPostBundle format](../../packages/sync/src/types.ts), with reviewed
`rights` entries containing `legacyPostId`, `locale` and `status` (`cleared`
or `unresolved`). Missing or conflicting clearance holds the locale.

```powershell
node --experimental-strip-types scripts/kinnso-agent-inventory.mjs --as-of 2026-12-12T00:00:00Z "$ApprovedLaravelBundle"
```

Use the actual review time for a new run. Pass `-` in place of a file for
stdin. Review the JSON decisions for IDs, localized public paths, collisions,
withdrawals, publication timing and rights. A `ready` result passes offline
validation. Keep the raw export and report in approved private storage.
Use invented records for fixtures. Publish assets only from sources with
verified provenance and rights.

Switch to `mirror` only after an authorized import and review of matching
public rows. It requires the original locale, ID, category and public URL slug
plus a currently published, eligible row. Places require their curated
supporting article. Mirror mode has no editorial fallback. Additional verified
articles use `KINNSO_AGENT_VERIFIED_ARTICLE_SOURCES` with `expiresAt` (UTC and
at most 31 days ahead) and `sources` entries containing `id`, lowercase
`locale` and canonical Kinnso article `url`. Derive this list from the reviewed
export and rights record. Recheck both public transports after a cutover.

Keep production providers, legacy jobs, Remix and public indexing in their
existing state. Content import, publication and any indexing change require
separate review and rollout authorization.

## Retention and future scope

The inbox stores a key digest and connection history. Revocation blocks future
delivery. A proposal remains pending until the owner discards it or the account
is deleted. Discard clears its content and keeps a minimal replay record.
At the 50-connection history cap, issuing a key can prune an expired
connection with no pending drafts along with its receipts. Account deletion
cascades through connections and receipts. There is no scheduled inbox purge.

Existing SMEassistant work, including verified brand workspaces and
branch-specific connections, is a future phase.
