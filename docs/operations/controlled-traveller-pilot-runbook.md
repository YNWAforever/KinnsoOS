# Controlled production traveller pilot runbook

Operating runbook for the controlled invited traveller pilot on `https://kinnso-os.vercel.app` for Hong Kong (`Q8646`) and Singapore (`Q334`). This document is local operating documentation. It grants no merge, deployment, hosted migration, configuration, invitation or participant-contact authority.

Approved references:

- [Controlled production traveller pilot design](../superpowers/specs/2026-12-15-controlled-production-pilot-design.md)
- [Controlled production traveller pilot implementation plan](../superpowers/plans/2026-12-15-controlled-production-pilot.md)
- [Reviewed city mapping migration](../../supabase/migrations/20261216090000_kinnso_traveller_pilot_cities.sql)
- [Mapping integration test](../../apps/journeys/tests/integration/traveller-pilot-cities.test.mjs)
- Approved verifier interface `python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed|pilot`
- Private facilitator session guide held in the ignored private directory

## 1. Authority and stop conditions

The approved design and implementation plan govern this pilot. Where plan Task 6 differs from the approved design on activation order, design §8.5 is binding. Every stage has an explicit owner approval gate. Run only the stage that has current approval, and record approval references, timestamps and evidence in the ignored private production record.

Global constraints:

- Cities are Hong Kong `Q8646` and Singapore `Q334`.
- Create four to six required traveller slots, capped at six non-withdrawn slots. Plan for up to six invitations to absorb a withdrawal while keeping four to six eligible required travellers for real-run completion. Use an English plus Hong Kong Traditional Chinese mix. Ask each traveller for their language. Never infer language from email, location or device.
- Keep `KINNSO_JOURNEY_FLOW_ENABLED=false` throughout the pilot. Do not grant v2 consent or write journey-flow events. Produce no Ops conversion funnel or attribution claim.
- Keep Kinnso.ai and Remix live. Keep SEO migration, payments, paid scans, automatic publishing and booking automation on hold. Booking remains request-only.
- This phase has no public launch, broad creator recruitment or new agent or MCP capability.
- Use additive migrations only. Never reset, reseed or broadly clean the shared hosted project. Preserve existing destination associations and guide records. Fail closed on ambiguous city matching or pre-existing mapping conflicts.
- Preserve existing collaboration and walk pilots, request history, bookmarks, saved trips and device recovery when the traveller pilot pauses or closes.
- Complete a real run only when four to six eligible required travellers remain and all seven manual checks pass with current evidence. Record missing evidence as `NOT_RUN` or unavailable and record any unmet gate honestly.

Data handling and allowed public identifiers:

- Known public catalogue identifiers are allowed in this runbook and in the private records. These include the reviewed Hong Kong and Singapore destination IDs and slugs, anchor place IDs, reviewed attraction place IDs and Wikidata QIDs, and the two public guide IDs used by the release-check SQL below. They are public catalogue identifiers already present in the reviewed mapping, public guide URLs and release checks.
- Never put participant names, email addresses, contact details, invite codes, invite delivery details, private notes, raw trip text, screenshots, credentials, provider secrets, raw observations or individual histories in this runbook, Git, the source archive or chat.
- Use named placeholders in public procedures and artifacts. Record concrete private evidence only in the ignored private production record and observation readout.
- The approved design does not make the rehearsal run ID public. Public documentation keeps the named placeholder `<REHEARSAL_RUN_ID>`. The private production record leaves the rehearsal and real run IDs blank until the controlled run records them.
- This reconciles the plan's leak and placeholder scan. The known public guide and destination identifiers required by the release checks are explicitly allowed here. Secrets, contacts, invite codes and private participant evidence remain forbidden, and the required placeholder scan must return no output before commit.

Stop immediately and keep the pilot closed when any of these occurs:

- A required owner approval is missing, stale or does not match the stage or candidate.
- Candidate CI is red, review has a blocking finding, the deployed source differs from `<CANDIDATE_SHA>` or the source archive hash differs.
- Approved notices, owner references or the private channel are missing or invented.
- Provider backup or verified restore-point evidence is absent, or the provider reports a failed status.
- A migration is ambiguous, fails, conflicts with an existing record, includes unexpected pending versions or returns an unknown client outcome.
- A reviewed guide is ineligible, unpublished, withdrawn or unopenable, a reviewed public attraction is missing or inactive, or destination matching is ambiguous.
- A signed-out visitor, outsider, withdrawn or removed participant, or nonpilot city receives contextual pilot controls or a guide shelf.
- Production pilot configuration is about to be deployed or is deployed before the designated real run has four to six eligible, active and consenting required travellers and has moved to `running`.
- The post-migration closed release gate or a pre-session authenticated or manual verification check lacks current recorded evidence.
- Production pilot shutdown or configuration removal, an application rollback, or a post-activation production deployment change proceeds without explicit owner approval after containment.
- Any v2 consent grant or journey-flow event is written, or the configured `KINNSO_JOURNEY_FLOW_ENABLED` value is not false.
- Any access, privacy, consent, wrong-guide, save or recovery failure is suspected.

## 2. Candidate, environment and approval record

Environment and candidate bindings:

| Item | Approved value or named placeholder |
| --- | --- |
| Production origin | `https://kinnso-os.vercel.app` |
| Protected preview origin | `<PROTECTED_PREVIEW_ORIGIN>` with deployment protection enabled |
| Hosted Supabase project | `<SUPABASE_PROJECT_REF>` shared by protected preview and production |
| Legacy sites kept live | `https://www.kinnso.ai/zh-tw` and `https://remix-kinnso-web.vercel.app` |
| Candidate revision | `<CANDIDATE_SHA>`, the merged production `main` commit containing PR #142 plus the reviewed mapping and verification changes |
| Source archive SHA-256 | `<SOURCE_ARCHIVE_SHA256>` |
| PR #142 approval reference | `<PR_142_APPROVAL_REFERENCE>` |
| PR #142 merge commit | `<PR_142_MERGE_SHA>` |
| Follow-up software PR reference | `<FOLLOW_UP_PR_REFERENCE>` |
| Follow-up head commit | `<FOLLOW_UP_HEAD_SHA>` |
| Follow-up merge approval reference | `<FOLLOW_UP_APPROVAL_REFERENCE>` |
| Production deployment | `<PRODUCTION_DEPLOYMENT_ID>` serving `<CANDIDATE_SHA>` |
| Last-good Journeys deployment | `<LAST_GOOD_DEPLOYMENT_ID>` |
| Private production record | `traveller-pilot-production-record.md` in the ignored private directory |

The source archive, deployed revision and rehearsal candidate SHA must identify the same commit `<CANDIDATE_SHA>`. The final merged production `main` commit is the only accepted candidate SHA. A previous green commit does not validate a newer revision.

Approval checkpoints:

| Gate | Required explicit owner approval | Stop before proceeding without it |
| --- | --- | --- |
| Publish and merge PR #142 | Approval naming the PR #142 merge scope after green CI and independent review | Merging PR #142 |
| Follow-up software merge | Separate approval for the rebased follow-up changes after green CI and independent review | Merging the follow-up pull request |
| Production deployment with pilot closed | Approval naming the candidate merge and deployment scope | Any production deployment or production environment change |
| Hosted Supabase backup and migration | Separate approval for the hosted backup and migration application, with a verified backup or restore point | Starting the authorized backup and migration stage and applying any hosted migration |
| Protected preview and rehearsal | Approval for the protected candidate, hosted backend and disposable rehearsal | Starting Section 5 |
| Real-run creation and configuration | Separate approval for the candidate, completed rehearsal, hosted project, protected enrollment origin and access policy, notices, owners and slot setup | Configuring the enrollment surface, creating or configuring the real run, or moving it to recruiting |
| Real invitations | Explicit approval for the cohort and protected invitation, claim, consent and activation steps, including any replacement in scope | Granting participant access or generating or delivering any real invitation |
| Production pilot activation | Separate approval for the designated production configuration, conditional on Section 6.3 passing immediately before deployment | Changing or deploying production configuration |
| Production shutdown and pilot configuration removal | Explicit owner approval before removing production pilot configuration or restoring pre-pilot values. Immediate Operations pause for containment does not wait for this approval | Removing production pilot variables or capability or restoring pre-pilot values |
| Application rollback or post-activation deployment change | Explicit owner approval before any application rollback, last-good deployment promotion or post-activation production deployment change. Immediate Operations pause for containment does not wait for this approval | Any application rollback or production deployment change after containment |
| Restore from backup | Separate explicit authorization after a failed or mismatched migration | Any restore action |

The owner supplies the approved cohort and private delivery channel. The privacy owner supplies final notice versions and digests. The support owner holds the private response channel and knows how to pause the run. Missing or invented references stop the rollout.

An immediate Operations pause for suspected access, privacy, tracking or service failure is containment and requires no prior owner approval. Record the pause and containment time, notify the owners, then obtain explicit owner approval for any longer shutdown, configuration removal, application rollback or deployment change.

Private production record template:

Use the ignored `traveller-pilot-production-record.md` for the controlled run. Leave every field blank until the controlled run produces evidence.

- Candidate bindings: `<CANDIDATE_SHA>`, `<SOURCE_ARCHIVE_SHA256>`, PR #142 references, follow-up references, `<PRODUCTION_DEPLOYMENT_ID>` and `<LAST_GOOD_DEPLOYMENT_ID>`.
- Approvals: each gate above with `<APPROVAL_REFERENCE>`, `<OWNER_REFERENCE>` and approval timestamp.
- Backup and recovery: `<BACKUP_ID_OR_TIMESTAMP>`, `<BACKUP_CREATED_AT>`, `<PROVIDER_REPORTED_STATUS>` and recovery evidence reference.
- Migration ledger: ledger before, exact pending candidate versions, dry-run output reference, isolated upgrade and rollback-only evidence, apply approval, ledger after and any unknown-outcome note.
- Inventories and mappings: published destinations matching Hong Kong and Singapore, place occupancy by UUID and provider identity, anchors, reviewed attraction rows with pre-migration `destination_id`, approvals, memberships, the two reviewed guides with versions, creator status, public visibility, `public.destination_id(guide)` and rendered-language entry checks.
- Protected preview and rehearsal: preview deployment, preview settings, three disposable accounts, pause and withdrawal denial, non-reactivation, replacement flow, `<REHEARSAL_RUN_ID>` recorded privately only after completion, completion status and zero journey-flow delta.
- Real run and notices: `<REAL_RUN_UUID>`, run status timestamps, `<PARTICIPATION_NOTICE_VERSION>`, `<PARTICIPATION_NOTICE_DIGEST>`, `<PRIVACY_NOTICE_VERSION>`, `<PRIVACY_NOTICE_DIGEST>`, `<COORDINATOR_OWNER_REFERENCE>`, `<SUPPORT_OWNER_REFERENCE>`, `<PRIVACY_OWNER_REFERENCE>`, `<ALERT_OWNER_REFERENCE>`, `<PRIVATE_CHANNEL_REFERENCE>`, aggregate cohort counts, protected enrollment checks, the recruiting and running transitions, the aggregate SQL checks in Sections 6.2 and 6.3 and the later production deployment timestamp.
- Configuration switches: closed values, preview values, production activation values, shutdown values and the recorded pre-pilot capability list and loop and matching values.
- Verification outputs: `verify-journeys-production.py` and `verify-traveller-pilot-production.py` JSON references for production only, covering initial closed, post-migration closed, pre-activation closed, configured pilot and final closed states. Keep protected-preview manual evidence separate from production JSON. Record the journey-flow rejection alongside the event count at every production check. Record the separate authenticated outsider denial, same-eligible-active-traveller approved-city pass and nonpilot-city denial with actor/run binding, running-state withdrawal denial, device and account recovery after pause and withdrawal, both-language active-consenting-traveller real paths, conditional request-form reachability, and optional genuine request evidence privately. Record sitemap and robots hashes, legacy-site results, exact journey-flow count checks and final baseline.
- Completion and handoff: completion or cancellation outcome, any unmet gate, all seven manual-check outcomes, shutdown time, data-preservation checks and the next-phase recommendation.

## 3. Hosted backup, read-only inventory and migration ledger

**STOP: Obtain explicit owner approval for the hosted Supabase backup and migration application before this section.**

If production `main` changed after the closed candidate verification in Section 4, restart that verification and record the new candidate. Do not apply a different revision.

### Hosted backup or verified restore point

Using the authorized Supabase project controls for `<SUPABASE_PROJECT_REF>`, create an on-demand backup or verified PITR restore point. The approved plan and design do not prescribe a backup CLI command. Record these exact backup result fields in the private production record:

- Backup ID or timestamp: `<BACKUP_ID_OR_TIMESTAMP>`
- Creation time: `<BACKUP_CREATED_AT>`
- Provider-reported status: `<PROVIDER_REPORTED_STATUS>`

If the project provides no createable recovery evidence, or the provider-reported status does not show a usable backup or verified restore point, stop before migration. Do not invent restore guarantees. Restore from the recorded point only under separate explicit authorization. A local reset, reseed, broad cleanup or improvised dump does not satisfy this provider backup gate.

### Read-only production inventory

Run these queries through the authorized read-only operator connection. Record only aggregate or catalog evidence privately. Do not export participant identities, invite codes, private trip text, raw observations, credentials or raw responses.

Objects introduced by candidate migrations can be absent before the migration stream is applied. Use the existence check below and record `NOT_AVAILABLE` for absent objects. Never treat an absent object as zero or as a passing result. Rerun the full inventory after the migration.

#### 3.1 Hosted migration ledger and pending candidate versions

Full hosted ledger:

```sql
select version, name
from supabase_migrations.schema_migrations
order by version;
```

Candidate reconciliation template. Populate `candidate_versions` from the exact reviewed files in `<CANDIDATE_SHA>` under `supabase/migrations/`. The expected final candidate version for this rollout is `20261216090000` from `20261216090000_kinnso_traveller_pilot_cities.sql`.

```sql
with candidate_versions(version) as (
  values
    ('<CANDIDATE_VERSION_1>'),
    ('<CANDIDATE_VERSION_2>')
)
select c.version,
       case when m.version is null then 'PENDING' else 'APPLIED' end as state
from candidate_versions c
left join supabase_migrations.schema_migrations m on m.version = c.version
order by c.version;
```

The pending list must contain only migrations from this candidate, ordered through `20261216090000`. Any unrelated pending version, missing candidate version or unexpected ledger drift stops the rollout.

#### 3.2 Published destinations matching Hong Kong and Singapore

This query applies the live `public.destination_id` published-destination matching predicate to the reviewed labels:

```sql
with labels(city, normalized) as (
  values
    ('Hong Kong', lower(btrim(regexp_replace(normalize('Hong Kong', NFKC), '[[:space:]]+', ' ', 'g')))),
    ('Singapore', lower(btrim(regexp_replace(normalize('Singapore', NFKC), '[[:space:]]+', ' ', 'g'))))
)
select l.city,
       l.normalized as match_label,
       d.id,
       d.slug,
       d.name,
       d.match_terms,
       d.status,
       d.sort_order,
       d.published_at,
       d.description is null as description_is_null,
       d.hero_image_url is null as hero_image_is_null
from labels l
join public.destinations d
  on d.status = 'published'
 and (
   lower(d.name) = l.normalized
   or d.slug = l.normalized
   or exists (
     select 1
     from public.destination_aliases a
     where a.destination_id = d.id and a.alias = l.normalized
   )
   or exists (
     select 1
     from unnest(d.match_terms) term
     where lower(term) = l.normalized
   )
 )
order by l.city, d.sort_order, d.id;
```

Also inventory any destination rows that already use the reviewed IDs, slugs or names, including non-published rows that could create a mapping conflict:

```sql
select id, slug, name, match_terms, status, sort_order, published_at
from public.destinations
where id in (
  '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e',
  '45561dec-59fc-4311-bf85-4e08eb1b0697'
)
or lower(slug) in ('hong-kong', 'singapore')
or lower(name) in ('hong kong', 'singapore')
order by id;
```

Stop if existing destination rows would make the reviewed Hong Kong or Singapore mapping ambiguous or conflict with the reviewed destination identity.

#### 3.3 Reviewed destination, anchor, approval, membership and attraction rows

Existence check before migration:

```sql
select to_regclass('public.kinnso_trip_destination_approvals') is not null as approvals_table_exists,
       to_regclass('public.kinnso_world_place_cities') is not null as memberships_table_exists,
       to_regprocedure('public.destination_id(public.guides)') is not null as destination_id_function_exists,
       to_regprocedure('public.trip_match_visible(public.guides)') is not null as trip_match_visible_function_exists,
       to_regclass('kinnso_internal.journey_flow_events') is not null as journey_flow_table_exists;
```

Run the anchor and reviewed-place inventory first. It does not depend on either approval or membership table and works before and after migration.

```sql
with reviewed(
  city, city_qid, destination_id, anchor_id, attraction_id, attraction_qid
) as (
  values
    ('Hong Kong', 'Q8646',
     '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e'::uuid,
     'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3'::uuid,
     '3af0653c-6581-5936-a774-9677579e1e4f'::uuid,
     'Q2900726'),
    ('Singapore', 'Q334',
     '45561dec-59fc-4311-bf85-4e08eb1b0697'::uuid,
     'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e'::uuid,
     '902c7717-af27-580d-b516-28d69efd2b18'::uuid,
     'Q17750009')
)
select r.city,
       r.city_qid,
       d.id as destination_id,
       d.slug as destination_slug,
       d.name as destination_name,
       d.match_terms as destination_match_terms,
       d.status as destination_status,
       d.sort_order as destination_sort_order,
       d.published_at as destination_published_at,
       a.id as anchor_id,
       a.name as anchor_name,
       a.timezone as anchor_timezone,
       a.provider as anchor_provider,
       a.provider_place_id as anchor_provider_place_id,
       a.status as anchor_status,
       a.destination_id as anchor_destination_id,
       p.id as reviewed_place_id,
       p.name as reviewed_place_name,
       p.timezone as reviewed_place_timezone,
       p.provider as reviewed_place_provider,
       p.provider_place_id as reviewed_place_provider_place_id,
       p.status as reviewed_place_status,
       p.destination_id as reviewed_place_destination_id
from reviewed r
left join public.destinations d on d.id = r.destination_id
left join public.places a on a.id = r.anchor_id
left join public.places p on p.id = r.attraction_id
order by r.city;
```

Independently check both unique keys in `public.places` before applying **any** migration in the stream. For each expected place the `OR` returns an occupant of either key, including a different UUID holding the provider identity. Two occupants indicate a split identity. A null actual ID means both keys are free. Run this even when approval or membership tables are absent.

```sql
with expected(id, provider, provider_place_id) as (
  values
    ('bd48e2c9-155f-4b7c-bc5d-25ca1af872b3'::uuid, 'manual', 'wikidata:Q8646'),
    ('f3fb3dc1-9957-4435-bc38-0a5b596cdb6e'::uuid, 'manual', 'wikidata:Q334'),
    ('3af0653c-6581-5936-a774-9677579e1e4f'::uuid, 'manual', 'wikidata:Q2900726'),
    ('902c7717-af27-580d-b516-28d69efd2b18'::uuid, 'manual', 'wikidata:Q17750009')
)
select e.id as expected_id, e.provider as expected_provider,
       e.provider_place_id as expected_provider_place_id,
       p.id, p.provider, p.provider_place_id, p.status, p.destination_id,
       p.name, p.timezone
from expected e
left join public.places p
  on p.id = e.id
  or (p.provider = e.provider and p.provider_place_id = e.provider_place_id)
order by e.provider_place_id, p.id;
```

**Stop before applying the stream** if either key is occupied unless both keys identify the same single `active` row. An existing anchor must also match the exact city name, timezone and destination below. Free anchor keys allow insertion. For attractions, preserve the existing destination and curated metadata. Section 1 still requires both reviewed public attractions to be present and active for this rollout. The migration can insert missing rows on an empty disposable target. Its `ON CONFLICT DO NOTHING` cannot reconcile mismatched identities and the subsequent check raises `TRAVELLER_PILOT_CITY_CONFLICT`. Record both lookups and the decision privately, then repeat after migration and require all four exact identities.

Next run the occupied-key conflict queries independently for each table that exists. If one table exists and the other is absent, run the available table's query and record only the absent table as `NOT_AVAILABLE`. The full-tuple expected-row query below cannot prove absence when a row occupies a unique key with different values.

Conflict scope. The approval table has unique keys `city_qid` (primary key) and `place_id` (unique). The membership table has unique keys `place_id` (primary key) and `place_qid` (unique). `destination_id` on approvals and `city_qid` on memberships are non-unique context matches.

Approval key and context inventory. Run when `approvals_table_exists` is true:

```sql
-- Unique-key conflicts: city_qid or place_id occupancy.
-- destination_id is context only.
select city_qid,
       place_id,
       destination_id,
       (city_qid in ('Q8646', 'Q334')
        or place_id in (
          'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3',
          'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e'
        )) as touches_unique_key,
       (destination_id in (
          '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e',
          '45561dec-59fc-4311-bf85-4e08eb1b0697'
        )) as destination_id_in_reviewed_set
from public.kinnso_trip_destination_approvals
where city_qid in ('Q8646', 'Q334')
   or place_id in (
     'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3',
     'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e'
   )
   or destination_id in (
     '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e',
     '45561dec-59fc-4311-bf85-4e08eb1b0697'
   )
order by city_qid, place_id, destination_id;
```

Membership key and context inventory. Run when `memberships_table_exists` is true:

```sql
-- Unique-key conflicts: place_id or place_qid occupancy.
-- city_qid is context only for other attractions in the reviewed cities.
select place_id,
       place_qid,
       city_qid,
       (place_id in (
          '3af0653c-6581-5936-a774-9677579e1e4f',
          '902c7717-af27-580d-b516-28d69efd2b18'
        )
        or place_qid in ('Q2900726', 'Q17750009')) as touches_unique_key,
       (city_qid in ('Q8646', 'Q334')) as city_qid_in_reviewed_set
from public.kinnso_world_place_cities
where place_id in (
    '3af0653c-6581-5936-a774-9677579e1e4f',
    '902c7717-af27-580d-b516-28d69efd2b18'
  )
   or place_qid in ('Q2900726', 'Q17750009')
   or city_qid in ('Q8646', 'Q334')
order by place_id, place_qid, city_qid;
```

Apply the conflict stop only to actual unique-key occupancy:

- Approval conflict. A row whose `city_qid` is `Q8646` or `Q334`, or whose `place_id` is a reviewed anchor ID, does not equal the exact expected approval tuple for that key.
- Membership conflict. A row whose `place_id` or `place_qid` belongs to a reviewed attraction does not equal the exact expected membership tuple.
- Broader context. Rows returned only because `destination_id` matches a reviewed destination or because `city_qid` matches a reviewed city require review against the reviewed identity. Stop only when they actually conflict. Do not reject a sound context row solely because it differs from the reviewed tuple.

Never skip an available table because the other table is absent.

Expected full-tuple verification. Run after migration, or before migration only when both tables exist. This confirms the expected rows and public catalogue state. The occupied-key queries above detect conflicting rows that miss the full expected tuple.

```sql
with reviewed(
  city, city_qid, destination_id, anchor_id, attraction_id, attraction_qid
) as (
  values
    ('Hong Kong', 'Q8646',
     '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e'::uuid,
     'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3'::uuid,
     '3af0653c-6581-5936-a774-9677579e1e4f'::uuid,
     'Q2900726'),
    ('Singapore', 'Q334',
     '45561dec-59fc-4311-bf85-4e08eb1b0697'::uuid,
     'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e'::uuid,
     '902c7717-af27-580d-b516-28d69efd2b18'::uuid,
     'Q17750009')
)
select r.city,
       r.city_qid,
       d.id as destination_id,
       d.slug as destination_slug,
       d.name as destination_name,
       d.match_terms as destination_match_terms,
       d.status as destination_status,
       d.sort_order as destination_sort_order,
       d.published_at as destination_published_at,
       a.id as anchor_id,
       a.name as anchor_name,
       a.timezone as anchor_timezone,
       a.provider as anchor_provider,
       a.provider_place_id as anchor_provider_place_id,
       a.status as anchor_status,
       a.destination_id as anchor_destination_id,
       ap.city_qid as approval_city_qid,
       ap.place_id as approval_place_id,
       ap.destination_id as approval_destination_id,
       m.place_id as membership_place_id,
       m.place_qid as membership_place_qid,
       m.city_qid as membership_city_qid,
       p.id as reviewed_place_id,
       p.name as reviewed_place_name,
       p.timezone as reviewed_place_timezone,
       p.provider as reviewed_place_provider,
       p.provider_place_id as reviewed_place_provider_place_id,
       p.status as reviewed_place_status,
       p.destination_id as reviewed_place_destination_id
from reviewed r
left join public.destinations d on d.id = r.destination_id
left join public.places a on a.id = r.anchor_id
left join public.kinnso_trip_destination_approvals ap
  on ap.city_qid = r.city_qid
 and ap.place_id = r.anchor_id
 and ap.destination_id = r.destination_id
left join public.kinnso_world_place_cities m
  on m.place_id = r.attraction_id
 and m.place_qid = r.attraction_qid
 and m.city_qid = r.city_qid
left join public.places p on p.id = r.attraction_id
order by r.city;
```

Expected reviewed destinations and anchors:

| City | Destination | Anchor |
| --- | --- | --- |
| Hong Kong (`Q8646`) | `id=0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e`, `slug=hong-kong`, `name=Hong Kong`, `match_terms={Hong Kong}`, `status=published`, `sort_order=1000`, `published_at=2026-12-15T00:00:00Z`, null description and hero image | `id=bd48e2c9-155f-4b7c-bc5d-25ca1af872b3`, `name=Hong Kong`, `timezone=Asia/Hong_Kong`, `provider=manual`, `provider_place_id=wikidata:Q8646`, `status=active`, `destination_id` equal to the Hong Kong destination |
| Singapore (`Q334`) | `id=45561dec-59fc-4311-bf85-4e08eb1b0697`, `slug=singapore`, `name=Singapore`, `match_terms={Singapore}`, `status=published`, `sort_order=1001`, `published_at=2026-12-15T00:00:00Z`, null description and hero image | `id=f3fb3dc1-9957-4435-bc38-0a5b596cdb6e`, `name=Singapore`, `timezone=Asia/Singapore`, `provider=manual`, `provider_place_id=wikidata:Q334`, `status=active`, `destination_id` equal to the Singapore destination |

Expected approvals, memberships and reviewed places:

| City | Approval row | Membership row | Reviewed place |
| --- | --- | --- | --- |
| Hong Kong | `city_qid=Q8646`, `place_id=bd48e2c9-155f-4b7c-bc5d-25ca1af872b3`, `destination_id=0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e` | `place_id=3af0653c-6581-5936-a774-9677579e1e4f`, `place_qid=Q2900726`, `city_qid=Q8646` | `3af0653c-6581-5936-a774-9677579e1e4f`, Victoria Peak Garden, active manual `wikidata:Q2900726` |
| Singapore | `city_qid=Q334`, `place_id=f3fb3dc1-9957-4435-bc38-0a5b596cdb6e`, `destination_id=45561dec-59fc-4311-bf85-4e08eb1b0697` | `place_id=902c7717-af27-580d-b516-28d69efd2b18`, `place_qid=Q17750009`, `city_qid=Q334` | `902c7717-af27-580d-b516-28d69efd2b18`, Bayfront Bridge, active manual `wikidata:Q17750009` |

Preservation rule: an existing reviewed attraction keeps its pre-migration `destination_id` and every other existing column, including a district destination association. Record the pre-migration `destination_id` from this query and confirm it is unchanged after migration. A newly inserted missing attraction points at the reviewed city destination. Existing destination rows must remain untouched.

**Disposable connected tests only.** The [connected catalogue fixture](../../apps/journeys/tests/e2e/helpers/traveller-pilot-catalog.ts) also requires the literal name `Bayfront Bridge` and timezone `Asia/Singapore` on the reviewed active manual `wikidata:Q17750009` row with its fixed UUID and `Q334` membership. A district association is allowed. A district-curated name or timezone can pass migration preservation and fail this fixture. Record that prerequisite with isolated test evidence. Use a matching disposable fixture for connected tests and never rename, move or edit hosted data to satisfy it.

#### 3.4 Reviewed guide rows, versions and public visibility

Run this after the candidate functions exist. Before migration, record the computed columns as `NOT_AVAILABLE` and capture the base guide, creator and latest-version rows separately without calling absent functions.

```sql
with reviewed_guides(id) as (
  values
    ('91675a00-7666-482a-9576-18a5f518b3fc'::uuid),
    ('c4380b8f-c23a-48e0-ac72-d0a7c652949b'::uuid)
),
latest_version as (
  select distinct on (gv.guide_id)
         gv.guide_id, gv.version, gv.published_at, gv.withdrawn_at
  from public.guide_versions gv
  join reviewed_guides rg on rg.id = gv.guide_id
  order by gv.guide_id, gv.version desc
)
select g.id,
       g.slug,
       g.title,
       g.city,
       g.status,
       g.published_at,
       g.creator_id,
       c.status as creator_status,
       (c.public_profile is not null) as creator_has_public_profile,
       lv.version as latest_version,
       lv.published_at as latest_version_published_at,
       lv.withdrawn_at as latest_version_withdrawn_at,
       case
         when g.id is null then null
         else kinnso_internal.discovery_guide_visible(g.id)
       end as discovery_guide_visible,
       public.trip_match_visible(g) as trip_match_visible,
       public.trip_match_city(g) as trip_match_city,
       public.destination_id(g) as destination_id,
       d.slug as destination_slug,
       d.name as destination_name
from reviewed_guides rg
left join public.guides g on g.id = rg.id
left join public.creators c on c.id = g.creator_id
left join latest_version lv on lv.guide_id = g.id
left join public.destinations d on d.id = public.destination_id(g)
order by g.id;
```

Expected reviewed guide mapping:

| Guide ID | Expected reviewed destination | Release checks |
| --- | --- | --- |
| `91675a00-7666-482a-9576-18a5f518b3fc` | Hong Kong `0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e` | Row exists, published and eligible, creator active with public profile, latest version not withdrawn, `discovery_guide_visible` true, `trip_match_visible` true, `destination_id` equals the Hong Kong destination, and the chosen public guide opens in its approved rendered language |
| `c4380b8f-c23a-48e0-ac72-d0a7c652949b` | Singapore `45561dec-59fc-4311-bf85-4e08eb1b0697` | Row exists, published and eligible, creator active with public profile, latest version not withdrawn, `discovery_guide_visible` true, `trip_match_visible` true, `destination_id` equals the Singapore destination, and the chosen public guide opens in its approved rendered language |

Use the private facilitator sheet for the agreed entry set. Verify at least one verified contextual entry per city, with English and Hong Kong Traditional Chinese both represented across the set, and verify each chosen entry in its rendered language. A withdrawn, renamed or ineligible guide requires explicit mapping review. Do not restore withdrawn content to make a check pass.

#### 3.5 Pilot run, participant and journey-flow counts

```sql
select
  (select count(*) from kinnso_internal.pilot_runs) as pilot_runs,
  (select count(*) from kinnso_internal.pilot_runs where run_type = 'traveller') as traveller_pilot_runs,
  (select count(*) from kinnso_internal.pilot_participants) as pilot_participants,
  (select count(*) from kinnso_internal.pilot_participants
    where role = 'traveller' and pilot_cohort_role = 'required_traveller') as required_traveller_slots;
```

Journey-flow table existence and count:

```sql
select to_regclass('kinnso_internal.journey_flow_events') is not null as journey_flow_table_exists;
```

Run the count query only when `journey_flow_table_exists` is true. Record the exact returned count as the pre-migration baseline `N`, including any nonzero value. When the table is absent before migration, record `NOT_AVAILABLE` and treat the candidate migration as creating the table.

```sql
select count(*) as journey_flow_events
from kinnso_internal.journey_flow_events;
```

Exact journey-flow count rules:

- Initial pre-migration closed gate in Section 4.1. When the journey-flow table exists, record the exact returned count `N` and a delta of `0` from that starting count. When the table does not exist, record `NOT_AVAILABLE` for the initial journey-flow count and initial delta. Do not treat absence as zero or fail the initial gate for lacking a count.
- Post-migration gate and all later checks. When an initial count `N` was recorded, the post-migration, pre-session and final counts must equal `N` exactly with delta `0`. A drop from a nonzero `N` to zero fails. When the migration creates the table after a `NOT_AVAILABLE` initial outcome, the post-migration count must be zero exactly, and all later counts must remain exactly zero with delta `0`.

These inventory totals include historical slots. Use the designated-run query in Section 6.2 for eligibility once the real run exists.

### Dry-run and apply the exact pending candidate migrations

Prerequisites:

- The owner approval for the hosted backup and migration application is recorded.
- The backup ID or timestamp, creation time and provider-reported status are recorded.
- The read-only inventory is captured and both place-key checks in Section 3.3 have passed. Stop on any conflict before applying even the first pending version.
- Isolated upgrade and rollback-only lifecycle tests passed on the exact candidate migration set.
- Production `main` still equals `<CANDIDATE_SHA>`.

Run from the repository root with the repository's pinned Supabase CLI and the authorized link for `<SUPABASE_PROJECT_REF>`:

```powershell
supabase migration list --linked
supabase db push --linked --dry-run
```

Confirm the linked project is `<SUPABASE_PROJECT_REF>`. Confirm the pending list contains only migrations from `<CANDIDATE_SHA>`, ordered through `20261216090000_kinnso_traveller_pilot_cities.sql`. Stop on any other pending migration, any missing expected migration or any prompt to reset, seed or clean data. Do not add `--include-all`, `--include-seed` or `--include-roles`.

After re-checking the fresh backup evidence and owner approval, apply the exact pending stream:

```powershell
supabase db push --linked
```

If the client outcome is unknown, stop and inspect the hosted migration ledger read-only before any further action. Do not automatically retry and do not run `supabase db reset`, `supabase db seed` or any destructive cleanup.

After apply, rerun the ledger and inventory queries. Expected results:

- Every pending candidate migration is recorded through `20261216090000`.
- Hong Kong and Singapore destination, anchor, approval and membership rows match the reviewed mapping exactly.
- Both reviewed attractions keep their pre-migration `destination_id` values.
- Both reviewed guides remain published and eligible, and `public.destination_id(guide)` returns the reviewed Hong Kong and Singapore destinations.
- Published destination matching is unique for both labels.
- Pilot-run and participant counts match the pre-migration inventory. When a pre-migration journey-flow count `N` exists, the post-migration count equals `N` exactly with delta `0`. When the migration creates the table, the count is zero exactly.

If any query fails or an expectation fails, keep the pilot closed and stop for investigation. Restore from the provider backup only under separate explicit authorization.

After the hosted checks pass, complete the fresh closed production gate in Section 4.2 before any Section 5 rehearsal.

## 4. Closed release checks

### 4.1 Initial closed candidate before hosted migrations

Pilot-closed production configuration before any candidate deployment:

```text
KINNSO_TRAVELLER_PILOT_RUN_ID = absent
KINNSO_TRAVELLER_PILOT_CITY_IDS = absent
KINNSO_TRIP_INTENT_PUBLIC_ENABLED = absent or false
KINNSO_JOURNEY_FLOW_ENABLED = false
KINNSO_ENABLED_CAPABILITIES = existing production capabilities without pilot
```

Record the existing production capability list and the current loop and matching values privately. Preserve unrelated live behavior and do not enable the traveller pilot during this stage.

Deploy `<CANDIDATE_SHA>` through the normal production deployment flow. Ensure production serves `<CANDIDATE_SHA>`, redeploying the same SHA after configuration-only changes if necessary. Save the verification JSON privately.

```powershell
$CandidateSha = '<CANDIDATE_SHA>'
python scripts/verify-journeys-production.py --expected-sha $CandidateSha
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Expected result: both commands exit `0` with `PASS`.

Verifier behavior for `verify-traveller-pilot-production.py`:

- Accepts only `https://kinnso-os.vercel.app` or an explicit loopback HTTP fixture origin above port 1024 with `--allow-loopback`. Rejects credentials, paths, queries and fragments.
- Uses a no-redirect transport, empty proxy handler, 15-second timeout and 4 MiB response bound. Parses anchors with `html.parser.HTMLParser` and checks headers case-insensitively.
- Prints one JSON report with `status`, `state`, `observedAt`, `scope` and checks. Includes only fixed status and check strings, with no response body, cookie or credential content. Exit `0` means every boundary passed. Exit `1` or any failed check fails closed.
- Proves the fixed public and signed-out boundary only. It does not establish cohort readiness, authenticated outsider or nonpilot-city denial, withdrawal denial, device or account recovery, or the real traveller path. Record those checks separately in Section 6.4.
- Exercises these exact released paths:

```text
GET /en/places/cities/q8646
GET /zh-HK/places/cities/q8646
GET /en/places/cities/q334
GET /zh-HK/places/cities/q334
GET /en/places/q2900726
GET /zh-HK/places/q2900726
GET /en/places/q17750009
GET /zh-HK/places/q17750009
GET /api/public-guides/matched?destinationId=00000000-0000-4000-8000-000000000001&cityId=Q8646
POST /api/telemetry/consent
POST /api/journey-flow
```

Closed and pilot verifier states:

| Boundary check | `--state closed` | `--state pilot` |
| --- | --- | --- |
| Eight released public pages | `200`, HTML, no parsed same-origin anchor to `/en/workroom/plan` or `/zh-HK/workroom/plan` with `planSource` | Same |
| Signed-out guide shelf `GET /api/public-guides/matched?...` | `403` | `401` |
| Guide shelf headers | `Cache-Control` has standalone `private` and `no-store` directives and `Vary` includes `Cookie` | Same |
| v2 consent `POST /api/telemetry/consent` with `{"accepted":true,"version":"v2"}` and same-origin `Origin` | `403` JSON `FORBIDDEN`, or fail-closed `503` JSON `UNAVAILABLE` with `retryable=true` when the existing production capability list has no `telemetry` capability; both must set no `Set-Cookie` | Same |
| Journey-flow `POST /api/journey-flow` with JSON `{}` and same-origin `Origin`, no cookie or authorization | `404`, no `Set-Cookie`, JSON `ok=false`, `code="NOT_FOUND"` | Same |
| Command exit and report status | Exit `0` and `PASS` only when every check passes | Same |

Require all 11 checks. The separate `journey-flow-denial` check uses an empty object with no grant, flow ID, stage or context. It cannot form a recordable event even if tracking is enabled. A `403`, a generic HTML `404` or any other mismatch fails. At every production verification, record the result, time and JSON reference together with the independent Section 3.5 count and delta. An initially absent event table allows `NOT_AVAILABLE` only for the count and delta. The HTTP check must still pass.

The shelf status distinction is intentional. `403` proves pilot-closed behavior. `401` in `pilot` state confirms the signed-out boundary in configured mode while signed-out callers remain denied. It cannot establish cohort readiness. Reject header parsing defects, cross-origin redirects, ambiguous or encoded HTTP authorities, hidden contextual anchors, unexpected denial cookies, mismatched cache headers and successful v2 consent. A `503 UNAVAILABLE` denial is accepted only with `retryable=true` and no cookie, because a disconnected telemetry capability cannot issue a grant and the current production capability list is preserved. Any other status or JSON failure is a release stop.

Capture the closed production baseline privately:

- Production sitemap body SHA-256, URL count and URL membership. Expected: 415 sitemap URLs and the same URL membership, canonical and hreflang baseline.
- `robots.txt` SHA-256 and allowlist.
- Existing Journeys routes in English and Hong Kong Traditional Chinese, including public entries and private trip recovery.
- Kinnso.ai `https://www.kinnso.ai/zh-tw` and Remix `https://remix-kinnso-web.vercel.app` returning their normal pages.
- No signed-out contextual Plan actions or guide shelf, and v2 consent denied without a cookie. When the journey-flow table exists at this initial pre-migration gate, record the exact starting count `N` and delta `0`. When the table does not exist yet, record `NOT_AVAILABLE` for the initial journey-flow count and delta without failing this gate. After the candidate migration creates the table, Section 4.2 requires a count of zero exactly.
- Hosted ledger, destination records and existing counts reconciling with the pre-existing baseline.

Record the closed baseline and the current production backup authorization status. **STOP here until the owner separately approves hosted schema work in Section 3.**

### 4.2 Fresh closed production gate after hosted migrations and before rehearsal

After Section 3 hosted migrations and post-apply checks pass, re-run the closed production verification before any Section 5 rehearsal. Production stays in the pilot-closed state. Save the fresh JSON outputs privately.

```powershell
$CandidateSha = '<CANDIDATE_SHA>'
python scripts/verify-journeys-production.py --expected-sha $CandidateSha
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Required fresh evidence:

- Both verifier commands exit `0` with `PASS`, and production still serves `<CANDIDATE_SHA>`.
- Fresh sitemap body SHA-256, URL count and URL membership match the recorded baseline. Expected: 415 sitemap URLs and the same URL membership, canonical and hreflang baseline.
- Fresh `robots.txt` SHA-256 and allowlist match the initial recorded baseline.
- Kinnso.ai `https://www.kinnso.ai/zh-tw` and Remix `https://remix-kinnso-web.vercel.app` return their normal public pages.
- Hosted migration ledger and read-only inventories match Section 3, both reviewed guides remain eligible and mapped, and pilot run and participant counts match the pre-migration inventory. When the initial pre-migration gate recorded a count `N`, the post-migration count equals `N` exactly with delta `0`. When the initial gate recorded `NOT_AVAILABLE` because the table did not exist, the post-migration count is zero exactly. A drop from a nonzero `N` to zero fails.
- `KINNSO_TRAVELLER_PILOT_RUN_ID`, `KINNSO_TRAVELLER_PILOT_CITY_IDS` and the `pilot` capability remain absent, and `KINNSO_JOURNEY_FLOW_ENABLED` remains false.

Record this post-migration closed gate privately. Do not start Section 5 rehearsal or Section 6 real-run work until it passes.

## 5. Protected preview and synthetic rehearsal

**Stop until the owner approves the protected preview and hosted rehearsal.** Record the required production activation and real invitation approvals before this stage and reconfirm each at its own gate. Creating and configuring the real run requires separate approval in Section 6.1.

Confirm the private record has the approved notice versions and digests, support, privacy and alert owner references, and the private channel. Missing or invented references stop the rollout. The protected preview and synthetic rehearsal start only after the Section 4.2 closed gate passes. During rehearsal use only disposable accounts on the same hosted Supabase project. Do not enroll real travellers until Section 6. Keep production closed. Before starting either run, stop if any other run occupies the single `recruiting`, `running` or `paused` registry slot. Preserve that run.

Use manual browser and authenticated application checks behind deployment protection. Record the preview deployment, observations, times and opaque references privately. Neither production verifier accepts a protected preview. Keep their allowlists unchanged and reserve `--allow-loopback` for owned local fixtures. Never disable protection or pass credentials to a verifier.

Preview configuration:

| Setting | Before rehearsal run exists | After rehearsal run exists |
| --- | --- | --- |
| `KINNSO_SITE_URL` | `<PROTECTED_PREVIEW_ORIGIN>` | Same protected HTTPS origin used for requests |
| `KINNSO_ENABLED_CAPABILITIES` | Existing production capabilities plus `pilot` | Same |
| `KINNSO_TRIP_INTENT_LOOP_ENABLED` | `true` | `true` |
| `KINNSO_TRIP_GUIDE_MATCHING_ENABLED` | `true` | `true` |
| `KINNSO_JOURNEY_FLOW_ENABLED` | `false` | `false` |
| `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` | `false` | `false` |
| `KINNSO_TRAVELLER_PILOT_RUN_ID` | absent | `<REHEARSAL_RUN_ID>` |
| `KINNSO_TRAVELLER_PILOT_CITY_IDS` | absent | `Q8646,Q334` |

Preview and rehearsal sequence:

1. Deploy a protected preview from `<CANDIDATE_SHA>` connected to the same hosted Supabase project `<SUPABASE_PROJECT_REF>`. Keep deployment protection enabled. Verify the backend, connected `ops` and `pilot` capabilities, sign-in and same-origin settings described in Section 6.1 using the rehearsal origin and disposable accounts. Production stays closed.
2. On the protected preview, sign in as an authorized Operations member and create a synthetic `traveller` run with candidate SHA `<CANDIDATE_SHA>` and production environment origin `https://kinnso-os.vercel.app`.
3. Configure the approved notices and owner and channel references. Add two required traveller slots using two distinct disposable acceptance accounts. Move to recruiting, claim both invitations, accept the current notices, activate both slots and move to running.
4. Set the protected preview's `KINNSO_TRAVELLER_PILOT_RUN_ID` to `<REHEARSAL_RUN_ID>` and `KINNSO_TRAVELLER_PILOT_CITY_IDS=Q8646,Q334`, then redeploy that preview at the same `<CANDIDATE_SHA>`.
5. Verify the exact-run path through the application on the protected preview using only disposable accounts. Confirm signed-out, outsider and nonpilot-city denial, with the same eligible active disposable traveller first passing an approved-city check and then being denied for a nonpilot city. Verify the mapped entry reaches Studio and the mapped guide shelf, and confirm no v2 tracking consent and a journey-flow delta of exactly `0`.
6. Before pausing, confirm both eligible active disposable accounts can access the running rehearsal pilot. Pause the running rehearsal run and confirm an otherwise eligible active disposable account loses pilot access on pause. Record this as run-wide pause denial. Pause denial alone does not prove withdrawn-slot denial.
7. While the run is paused, withdraw the second initial disposable account through the normal registry withdrawal path. Confirm the registry shows withdrawn and that the account cannot be reactivated or reused in that run. The participant row keeps its `(run_id, user_id)` binding and registry status rules reject returning a withdrawn slot to active. Confirm the run cannot move directly from paused to running with only one eligible traveller.
8. Move paused to recruiting. Confirm the Operations snapshot shows one remaining eligible current required slot, `readyToBegin` false and the original acceptance start preserved. Add a third distinct disposable acceptance account as a replacement required traveller slot through the ordinary invitation, claim, current-notice acceptance and activation path. With two eligible required travellers, move recruiting to running.
9. Running-state withdrawal denial check. With the rehearsal run running and two eligible required travellers, confirm the remaining eligible account and the replacement account both regain or retain pilot access, while the withdrawn account remains denied contextual pilot controls, guide shelf and matching. Record both the negative withdrawal result and the positive eligible-account result. Only this running-state check establishes withdrawn-slot denial. Pause denial alone does not prove it.
10. Optional completion guard check. Pause the replacement slot and confirm completion is refused while only one eligible traveller remains. Reactivate the paused replacement, then complete the rehearsal with two eligible required travellers and no manual checks. Confirm the rehearsal writes no v2 grant, adds no journey-flow event (delta exactly `0`) and leaves no manual check as passing.
11. Record the completed rehearsal run ID only in the private production record. Public documentation keeps the named placeholder `<REHEARSAL_RUN_ID>` because the design does not publish the rehearsal run ID.
12. Account count check. The rehearsal uses three distinct disposable acceptance accounts in total: two initial travellers, one withdrawn traveller who stays ineligible for that run, and one replacement traveller. Two eligible required travellers close the rehearsal. Confirm the rehearsal is completed for the same `traveller` run type and `<CANDIDATE_SHA>`, with journey-flow delta exactly `0` and production still closed.

Do not map a production collaboration or walk run into this pilot. Do not insert creator or merchant slots into a traveller-only run.

## 6. Real run, invitations and production activation

The approved design §8.5 controls the activation order. Where plan Task 6 differs, design §8.5 is binding. Production remains in the pilot-closed state while the real run is created, real invitations are issued and claimed, travellers accept current notices and are activated, cohort readiness is confirmed at four to six eligible required travellers, and the real run is moved to `running`. Require the fresh read-only SQL gate in Section 6.3 immediately before the production change and deployment.

Production pilot configuration table from the approved design:

| Setting | Pilot value |
| --- | --- |
| `KINNSO_TRAVELLER_PILOT_RUN_ID` | UUID of the designated production traveller run |
| `KINNSO_TRAVELLER_PILOT_CITY_IDS` | `Q8646,Q334` |
| `KINNSO_TRIP_INTENT_LOOP_ENABLED` | `true` |
| `KINNSO_TRIP_GUIDE_MATCHING_ENABLED` | `true` |
| `KINNSO_ENABLED_CAPABILITIES` | Existing production capabilities plus `pilot` |
| `KINNSO_JOURNEY_FLOW_ENABLED` | `false` |
| `KINNSO_TRIP_INTENT_PUBLIC_ENABLED` | Absent or false |

In commands and records, write the designated production traveller run UUID as `<REAL_RUN_UUID>`. The pilot configuration overrides accidental public measurement enablement. Verification must still prove the configured `KINNSO_JOURNEY_FLOW_ENABLED` value is false and that v2 consent and journey-flow writes are rejected. Configuration changes use the normal Vercel production environment and deployment flow. The candidate commit `<CANDIDATE_SHA>` and source archive stay unchanged.

Sequence:

### 6.1 Create and configure the real run while production stays closed

**Stop until the owner explicitly approves real-run creation and configuration, including use of the protected preview for real enrollment.** Record the scope, time and reference separately from invitation and production activation approvals. Rehearsal access alone is insufficient.

Use the exact candidate on `<PROTECTED_PREVIEW_ORIGIN>` as the enrollment surface. Complete the protected-preview readiness checks below before creating the run and repeat those checks for any replacement enrollment.

**Gate A readiness.** Before calling `createRun`, verify and record all readiness inputs privately under [Section 8.1 of the approved learning-pilot design](../superpowers/specs/2026-12-16-real-traveller-learning-pilot-design.md#81-gate-a-readiness-before-a-real-run-exists). Stop before creation if any input or evidence is missing or unverified. Obtain and record the separate owner approval for real-run creation and configuration.

- Confirm an approved cohort of at least five candidates, preferably six, including one who knowingly agrees to the voluntary pre-session withdrawal check. Ask each traveller their chosen language and confirm representation of English and Hong Kong Traditional Chinese.
- Verify the current approved participation and privacy notices, their versions and SHA-256 digests, and the coordinator, support, privacy and alert owner references. Confirm the current request-only inbox handler and monitoring arrangement for the window.
- Confirm the approved protected-preview policy, individually authorized access and enrollment window, private invitation and support channels, assigned reviewers for all seven manual checks, and the planned seven-day observation window and return-check method.
- Verify a fresh backup under the approved policy and record the restore reference. Confirm closed production, v2 tracking off, eligible reviewed city mappings and guides, the exact candidate and matching completed rehearsal, and that no real or other live run occupies the active registry slot.

Verify the following protected-preview checks as part of enrollment readiness.

- Keep deployment protection enabled on the pages, sign-in, callback and APIs. Restrict access to authorized Operations staff and, only after invitation approval, individually approved travellers for the enrollment window. Confirm an unapproved visitor is blocked. Use individual access and each person's own Journeys session. Never distribute bypass credentials, share sessions or grant travellers Operations privileges.
- Set preview `KINNSO_SITE_URL` to the exact protected HTTPS origin without a path, query or fragment. Verify that sign-in and any `/callback` return stay on that approved origin. For UI writes, `Origin` must equal the configured origin and `Host` must equal its host. Stop on cross-site forwarding. The run's `environmentOrigin` remains `https://kinnso-os.vercel.app`.
- Confirm `KINNSO_SUPABASE_URL`, `KINNSO_APPROVED_SUPABASE_ORIGIN` and `KINNSO_LEGACY_AUTH_ORIGIN` identify the same approved hosted project origin used by production. Verify `KINNSO_SUPABASE_PUBLISHABLE_KEY` is configured without copying its value. Confirm `KINNSO_ENABLED_CAPABILITIES` includes `pilot` for enrollment and `ops` for the control room, with both connected. Run mutations require an active Operations `admin` or `owner`.
- Apply the Section 5 **Before rehearsal run exists** settings to a protected deployment of the same candidate for enrollment. Confirm it serves the approved origin with no rehearsal bindings. Keep `KINNSO_TRAVELLER_PILOT_RUN_ID` and `KINNSO_TRAVELLER_PILOT_CITY_IDS` absent, `KINNSO_TRIP_INTENT_PUBLIC_ENABLED=false` and `KINNSO_JOURNEY_FLOW_ENABLED=false`. Registry writes need the connected `pilot` capability. Production lacks it during initial enrollment and cannot accept these writes. Stop on any failed access, origin, project or configuration check.

In protected Operations (`/en/ops?view=pilot` or `/zh-HK/ops?view=pilot`, backed by `/api/ops/pilot`), use `createRun` to create a `real` `traveller` run for `<CANDIDATE_SHA>` and the production environment origin. In `draft`, use `configureRun` to reference the completed same-type rehearsal `<REHEARSAL_RUN_ID>`, pin both approved notice versions and digests, and supply owner and private channel references. Use `addParticipant` to add four to six `required_traveller` slots. Confirm there are no other roles, content intakes or collaboration records.

Move the run from `draft` to `recruiting` with `setRunStatus`. Confirm the status and `acceptanceStartedAt` before issuing invitations. Claims and consent require `recruiting` or `running`. Neither `draft` nor `paused` accepts them.

### 6.2 Invite, claim, accept and activate the cohort while production stays closed

1. **Stop until the owner explicitly approves real invitations and protected participant access.** Confirm the candidate, origin, cohort, mapped entries, notices and channel. Check the designated run is `recruiting` and ready to begin with four to six current required slots.
2. On protected Operations use `createInvite` for each approved slot. Deliver each expiring single-use code, the protected page address and the approved notices through the approved private channel. Never put codes in URLs, records, logs, shell history, chat or repository files.
3. Each traveller passes deployment protection, signs in with their own eligible account at `/en/pilot` or `/zh-HK/pilot` on that same protected origin, and uses **Claim invitation**. The page reads `GET /api/pilot` and submits `claimInvite` via `POST /api/pilot`. Confirm the correct run and a joined slot. The traveller reviews both supplied notices, compares the displayed versions and SHA-256 digests, then chooses **Accept these notices** (`acceptConsent` on the same API) only if they agree. This is participation and privacy consent. Keep v2 tracking off.
4. Protected Operations refreshes the designated run, confirms account linkage and consent, then uses `setParticipantStatus` to make that slot `active`. Never claim or accept on a traveller's behalf. Resolve failures or withdrawals through the registry. End participant preview access after enrollment and verify protection remains in place.
5. Check the Operations snapshot for the intended run, current slot states and absence of other roles, content or collaboration. Run the aggregate query below with status `recruiting`. Only when it passes, move the run to `running` and record the time. Keep production closed throughout.

#### Authoritative cohort check

Use a fresh statement on the authorized read-only operator connection to the shared hosted project. Use the designated real UUID and exact candidate SHA privately. The operator needs existing permission to evaluate the internal function and its underlying data. Stop on denied access, missing evidence or a query error. Never expose or grant the function to application clients.

```sql
select r.status as run_status,
       counts.current_slots,
       counts.active_required_travellers,
       kinnso_internal.pilot_traveller_cohort_ready(r) as cohort_ready
from kinnso_internal.pilot_runs r
cross join lateral (
  select count(*) as current_slots,
         count(*) filter (
           where p.role = 'traveller'
             and p.pilot_cohort_role = 'required_traveller'
             and p.status = 'active'
         ) as active_required_travellers
  from kinnso_internal.pilot_participants p
  where p.run_id = r.id and p.status <> 'withdrawn'
) counts
where r.id = '<REAL_RUN_UUID>'::uuid
  and r.run_type = 'traveller'
  and r.data_classification = 'real'
  and r.candidate_release_sha = '<CANDIDATE_SHA>'
  and r.environment_origin = 'https://kinnso-os.vercel.app';
```

Require exactly one row with the expected status, `cohort_ready = true` and equal `current_slots` and `active_required_travellers` counts between four and six inclusive. Only with that true result does the active count prove four to six eligible consenting required travellers. The function checks distinct eligible accounts, consent strictly after acceptance started and the current participation version and combined participation/privacy consent digest for every non-withdrawn slot. Operations displays linkage and consent indicators but cannot prove those conditions. Preserve historical withdrawn rows and exclude them from both counts.

Record only status, both aggregate counts, readiness, observation time and an opaque evidence reference for each query. If any condition fails, stop. Keep production closed before activation or pause the configured run immediately. Resolve the issue through the approved registry workflow or cancel and record the gap.

Before Section 6.3, confirm production pilot configuration is still closed:

```powershell
$CandidateSha = '<CANDIDATE_SHA>'
python scripts/verify-journeys-production.py --expected-sha $CandidateSha
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Both commands must exit `0` with `PASS`. Record the JSON privately. Only then proceed to Section 6.3.

### 6.3 Deploy the approved production pilot configuration after the cohort and running gate

**Stop until the owner separately approves production pilot activation.** Reconfirm the completed rehearsal, notices, owners, verified hosted schema and mappings, provider backup and closed production evidence. Refresh Operations for the intended run and absence of other roles, content intakes or collaboration records.

Immediately before changing production configuration, rerun the Section 6.2 SQL in a fresh read-only snapshot. Require exactly one designated row, `run_status = running`, `cohort_ready = true` and equal current and active required counts of four to six. Record the aggregate result, time and reference privately. An earlier successful transition to `running`, an Operations snapshot or a signed-out HTTP result alone is insufficient. Stop on drift, missing evidence or any failed condition.

Only then set the exact production configuration above for `<REAL_RUN_UUID>`. If configuration and deployment are separate steps, repeat the same SQL gate immediately before deployment. Stop on any change or failed check. Deploy the same `<CANDIDATE_SHA>` through the normal production flow with the unchanged source archive and save the production verification JSON privately.

```powershell
$CandidateSha = '<CANDIDATE_SHA>'
python scripts/verify-journeys-production.py --expected-sha $CandidateSha
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state pilot
```

Expected result: both commands exit `0` with `PASS`. Public pages remain clean with no signed-out contextual Plan anchor. The signed-out guide shelf returns `401` in configured pilot state, with `private`, `no-store` in `Cache-Control` and `Cookie` in `Vary`. v2 consent returns `403` JSON `FORBIDDEN` when telemetry is connected, or fail-closed `503` JSON `UNAVAILABLE` with `retryable=true` when the preserved production capability list has no `telemetry` capability; neither may set `Set-Cookie`. Require `journey-flow-denial` to report `404` and confirm journey-flow delta exactly `0`.

The `401` result confirms the signed-out boundary in configured mode. It cannot establish cohort readiness. The fresh pre-deployment SQL result establishes cohort readiness. Do not begin the first session until Section 6.4 passes.

### 6.4 Pre-session authenticated, recovery and real-path verification

These are separate authenticated or manual checks. The credential-free production verifier proves only fixed public and signed-out paths. Record separate current passing evidence for every applicable item below before the first session, using approved private channels and opaque references. Every applicable gate must have current passing evidence. A recorded no-request-option outcome for a guide that offers no request option is honest and not applicable, not a failure. If an opened eligible guide offers a request option but the form is unreachable, record a failure and blocker or gap. That failure does not qualify as passing evidence or readiness. Do not store participant names, contact details, trip text or credentials in Git, the source archive or chat. Missing passing evidence blocks the first session. Rehearsal evidence from Section 5 does not replace these production checks.

| Pre-session gate | Required separate evidence |
| --- | --- |
| Authenticated outsider denial | Sign in with an approved authenticated outsider account that is not a participant in the designated real run. Confirm the account receives no contextual pilot controls or guide shelf, and direct pilot or matching requests are denied. Record the account role reference, time, request outcome and evidence reference privately. |
| Authenticated nonpilot-city denial with the same eligible active traveller | Use the same eligible, active, consenting required traveller bound to the designated real run. First confirm an approved-city pilot check (`Q8646` or `Q334`) passes and reaches the pilot entry or shelf. Then, as that same traveller, request a nonpilot city or destination and confirm denial with no pilot controls or shelf. Confirm the configured city list contains only `Q8646,Q334`. Record both results, the opaque actor/run binding reference, time and configured cities privately without private content. |
| Withdrawal denial and non-reuse while running | Use an approved pre-session withdrawal check that leaves four to six eligible required travellers. Confirm the run is running and eligible active accounts have access. Record the withdrawal in the registry. Confirm while the run is running, or after returning to running with a replacement, that eligible accounts regain or retain access and the withdrawn account is denied contextual controls, guide shelf and matching and cannot be reactivated or reused in that run. Pause-only denial does not prove withdrawn-slot denial. If the check reduces the eligible cohort below four, pause immediately and complete the Section 10 replacement procedure before the first session. Record both results, the opaque actor/run binding reference and time privately without private content. |
| Device and account recovery after pause and on resume | With active participant cooperation, confirm a device draft survives a pause and reopens in the same browser. Confirm an already imported or saved account trip opens through the ordinary trip page or My trips without the original link, and that bookmarks and request history remain available. Confirm active-participant contextual actions and matching return `403` while paused. Resume `running` and confirm pilot access returns. Record the evidence without storing trip text. |
| Device and account recovery after withdrawal | With the withdrawn account from the withdrawal check, confirm the existing device draft and saved account trip still open through ordinary device and account recovery, and that bookmarks and request history remain available. Confirm contextual pilot access and matching stay denied. Record the evidence without storing trip text. |
| Eligible active traveller real path in English | With an eligible active, consenting required traveller bound to the designated real run and approved for English, confirm the mapped entry appears in their requested account language, the contextual action opens Studio with the selected place or question without an automatic AI model call, a device draft saves and reopens, a confirmed account import opens from the receipt, the saved trip reopens from My trips, the mapped guide shelf lists up to three eligible guides, and a guide opens. If the opened eligible guide offers a request option, record a `pass` only when the request-only form is reachable. An offered but unreachable form is a failed blocker or gap and does not qualify as passing evidence. When the guide has no request option, record the honest no-request-option outcome as not applicable. A genuine request remains optional and traveller-initiated. Confirm no v2 grant and journey-flow delta exactly `0`. |
| Eligible active traveller real path in Hong Kong Traditional Chinese | Repeat the real-path check with an eligible active, consenting required traveller bound to the designated real run and approved for Hong Kong Traditional Chinese, in their rendered account language. Confirm the same mapped entry, Studio context, draft save and reopen, account import and receipt, My trips reopen, guide shelf and guide open. If the opened eligible guide offers a request option, record a `pass` only when the request-only form is reachable. An offered but unreachable form is a failed blocker or gap and does not qualify as passing evidence. When the guide has no request option, record the honest no-request-option outcome as not applicable. Keep booking request-only and any genuine request optional and traveller-initiated. Confirm no v2 grant and journey-flow delta exactly `0`. |
| Request-form reachability when offered and optional genuine request | If the opened eligible guide offers a request option, record a `pass` only when the request-only form is reachable for that guide, separately for English and Hong Kong Traditional Chinese. If the guide offers a request option but the form is unreachable, record a failed check as a blocker or gap. That failure does not qualify as passing evidence or readiness. Resolve it and record current passing evidence before readiness, or explicitly report the unresolved blocker or gap to the owner before any session decision. If the guide offers no request option, record the honest no-request-option outcome as not applicable, not as a failure. A genuine request is optional, requires the traveller's own action and is recorded only when the traveller chooses to submit. Booking remains request-only. |
| Acceptance tracking and consent boundary | Confirm no v2 consent grant is written and confirm `KINNSO_JOURNEY_FLOW_ENABLED=false`. Require the production verifier to show v2 consent denied without a cookie and `journey-flow-denial` passing with `404`. When a pre-migration count `N` was recorded, the journey-flow event count equals `N` exactly with delta `0`. When the migration created the table, the count is zero exactly. A drop from a nonzero baseline to zero fails. |

Record each result, evidence reference and time privately. If any boundary fails, pause the run and stop. Begin the first session only when every applicable gate has current passing evidence, and a guide with no request option has the recorded honest no-request-option or not-applicable outcome. An offered but unreachable request form is a failed blocker or gap, never passing evidence or readiness. Resolve it and record passing evidence before readiness, or explicitly report the unresolved blocker or gap to the owner before any session decision. A session does not begin while any applicable gate lacks current passing evidence. A missing passing evidence item blocks the first session.

## 7. Session facilitation and daily control checks

The default observation window is seven days from the first facilitated live traveller session after production activation and the Section 6.4 pre-session gates pass. Ask for a return check two to seven days after each first session, inside the approved window where possible. The owner may approve one extension to no later than day 14 from the first live session when scheduling, support, or return evidence is incomplete. Record actual session and window dates privately, including any revised end in the private readout. If evidence is still missing at the approved end, record an incomplete or inconclusive outcome and the gap.

Treat required pre-session authenticated and recovery checks as preparation exposure. Record that exposure privately and exclude it from first-use observation. See the [learning-pilot design](../superpowers/specs/2026-12-16-real-traveller-learning-pilot-design.md#73-evidence-definitions) for the rationale and evidence definitions.

- **Return visit.** A traveller returns on a later calendar day within the approved window and opens the site through any ordinary route. Reopening a saved trip alone is recorded as a reopened trip and a return visit.
- **Useful second session.** In addition to returning, the traveller takes a meaningful action with their saved planning content or starts another plan. Examples include reopening a saved trip and inspecting or opening its matching guide, editing or continuing the trip, or planning from another entry. Merely opening the site or an acknowledgement does not qualify. Do not require a booking request.
- **Material assistance.** A recorded material assistance event occurs when a traveller says they cannot continue, abandons the step because they cannot find the next action, or needs the facilitator to supply more than a minimal hint, such as pointing out or performing the next step. A small hint is recorded as help, and whether the traveller then continues unaided is recorded separately.
- **Same obstacle.** The facilitator records the journey step and a short non-identifying cause category for each material blocker, such as unclear context, unclear action, save or import error, recovery failure, guide relevance or language, or unclear guide action. The same step with different causes is two single observations, not a repeated obstacle. The first repeated product blocker needs the same step and cause for at least two travellers. The privacy owner reviews the final category descriptions for disclosure risk.

The observed journey is:

```text
Place or travel answer -> Plan with Studio -> device draft or saved account trip -> reopened trip -> matching creator guide -> return visit or request form
```

Use the private facilitator session guide for the introduction and return check. Session controls:

- Invite four to six required travellers with an English plus Hong Kong Traditional Chinese mix. Ask each traveller for their language. Do not infer language from email, location or device.
- Explain how to stop and withdraw using the approved notice. Session observation is voluntary. Let travellers choose their usual analytics preference. Journey tracking stays off.
- Give one starting page and one task at a time. Ask the traveller to use an imaginary trip. Let them try unaided before offering help. Keep the screen under the traveller's control for sign-in, personal information and confirmation steps. Record help only when it is offered.
- Keep booking request-only. Show where a traveller could ask about availability if the booking option appears. Travellers can stop at the form and send a genuine request only when they want a reply. Availability questions and booking confirmation stay separate.
- Keep participant names, contact details, invite codes, private notes, raw trip text, screenshots, individual histories and raw observations in approved private channels. Record only non-identifying observations in the private observation readout. Default to overall group totals and apply the Section 8 suppression and combining rules to any language or city context.

Daily control checks:

- Check Operations health, authentication failures, pilot access errors, invitation errors, session or request errors and service availability.
- Keep the named support and privacy contacts ready through the approved private channel.
- Confirm `KINNSO_JOURNEY_FLOW_ENABLED=false`. Repeat the Section 6.3 production pilot boundary command while configured. Record v2 consent denial and `journey-flow-denial` (`404 NOT_FOUND`, no cookie) alongside the event count and delta. Require the exact Section 3.5 baseline and delta `0`.
- Pause the running run immediately on any suspected access or privacy failure, wrong-guide match or tracking concern. This immediate pause is containment and requires no new approval. Confirm pilot access closes, record the containment time, escalate through the approved private channel and resume only after correction and passing checks. Obtain explicit owner approval for any extended shutdown, configuration removal or deployment change after containment.

## 8. Return checks and group readout

Ask for a return check two to seven days after each first session. On the return visit, ask the traveller to sign in and find the saved trip without the original link, note whether they found a useful guide and note whether they chose to submit a genuine request.

The private observation readout defaults to overall group totals across all invited required travellers. Language, city or language-by-city breakdowns appear only when aggregate disclosure is safe. Use the nine observed steps as separate facts:

| Observation step | Readout rules |
| --- | --- |
| Reached Studio | Count people who reached Studio with the intended place or question. The denominator is the people who reached this step. |
| Device save | Count people who saved a draft on the device. Keep optional skips separate from failures. |
| Account import | Count people who confirmed an account import. Keep device draft and account import separate. |
| Reopened trip | Count people who reopened the saved trip from the confirmation, My trips or the device draft in the same browser. Record the path in non-identifying notes. |
| Guide opened | Count people who opened a matched guide. |
| Guide useful | Count people who found the guide useful. Ask or observe before recording a finding. |
| Request form reached | Count people who reached the existing request-only form only when the opened eligible guide offers a request option. When a guide has no request option, record not applicable or unavailable for that guide and do not count it as a failure. |
| Genuine request submitted | Count people who chose to submit a genuine request. Submission is optional, traveller-initiated and recorded only when chosen. A form visit and a submitted request are separate facts. Booking remains request-only. |
| Return visit | Count people who returned and found or reopened the saved trip without the original link. |

Readout rules:

- The invited denominator is the number of invited eligible required travellers. For each later step, the denominator is the number of people who reached the step.
- Record the overall invited denominator and each step denominator, needed help, recovery without help, skipped optional steps and `NOT_OBSERVED` notes.
- Default to overall group totals. Do not report a language-only, city-only or language-by-city outcome cell if it identifies one person directly or by subtraction from totals.
- Four to six travellers across two languages and two cities can create singleton cells and totals that allow a singleton to be derived. Suppress or combine categories before reporting, and apply complementary suppression when an omitted cell could be derived from published totals.
- Use combined categories, such as both languages combined or both cities combined, and label them as combined. Report language or city context only where aggregate disclosure is safe. Apply the same suppression and combining rule to denominators, counts, assistance, recovery and context counts.
- Never add individual rows or reconstruct individual outcomes in notes. Keep language and city context only at a level that cannot identify a person directly or by subtraction.
- Unobserved or missing evidence stays `NOT_OBSERVED` or unavailable. Never convert missing evidence into zero, a pass or a failure.
- A help prompt is a finding about usability. Record whether the traveller recovered without help.
- Keep names, email addresses, contact details, invitation codes, private notes, raw trip text, screenshots, raw prompts, timestamps and individual histories out of the readout, Git, the source archive and chat.
- Existing privacy-preserving aggregate discovery counters may continue under the current preference. They are not linked pilot evidence.
- Report the overall invited denominator, counts reaching each observed step from overall totals or safe combined categories, assistance needed, recovery without help and the first repeated blocker. Do not claim conversion rates, revenue, search recovery, AI citation impact or causality from a small cohort.

## 9. Manual evidence and completion

Assign accessibility, device, privacy, support and alert reviews to internal reviewers. Cohort travellers can participate without disclosing device ownership or accessibility needs. Use observed real-path evidence for `traveller_usability`.

Evidence is current when recorded for the designated real run while it is `running`, after production activation, against the same application revision and configuration. A pause preserves current evidence. Replacement preserves applicable reviews of unchanged behavior. Rerun any check affected by a later approved change to its reviewed path or configuration.

The seven manual check codes for a real traveller run are:

```text
traveller_usability
privacy_support
alert_owner
physical_ios
physical_android
voiceover
nvda
```

| Manual check code | Review evidenced |
| --- | --- |
| `traveller_usability` | Traveller usability review of the real path with current evidence |
| `privacy_support` | Privacy and support readiness review with current evidence |
| `alert_owner` | Alert owner readiness review with current evidence |
| `physical_ios` | Physical iOS device review with current evidence |
| `physical_android` | Physical Android device review with current evidence |
| `voiceover` | VoiceOver screen-reader review with current evidence |
| `nvda` | NVDA screen-reader review with current evidence |

Evidence rules:

- After each review, while the designated real run is `running`, first choose **Attach evidence reference** for that specific check in Operations. Confirm `addEvidenceReference` succeeded with the correct `checkCode`, `entityType=manual`, the run ID as both `runId` and `entityId`, no participant ID and an opaque `ref:<ID>`. Record the attachment time privately.
- Only then choose **Record manual check result** (`setManualCheck`) on the same check. A `pass` requires the **same** `evidenceReference` and a current, non-identifying `observedSummary`. Refresh and verify the result. Stop on missing, stale or mismatched evidence. Never fabricate a review or pass.
- Leave unperformed checks as `not_run` in the registry and report them as `NOT_RUN` or unavailable. Missing evidence blocks completion.
- A real run may move to `completed` through Operations only when four to six eligible required travellers remain, all seven manual checks pass with current evidence and the Operations snapshot shows no content or collaboration records in the traveller run.
- Immediately before completion repeat the Section 6.2 query for `running` and require the Section 6.3 eligibility result. Every current slot must qualify. Historical `withdrawn` slots remain in the registry, are excluded from current eligibility counts and do not block completion. Never delete or reactivate them.
- If four to six eligible required travellers do not remain, or any manual check lacks current passing evidence, pause or cancel the real run and record the exact unmet gate.
- A synthetic rehearsal requires two eligible synthetic travellers and no manual checks.
- After completion, pause or cancellation, confirm participant pilot access and guide matching are denied. Then capture the group readout, obtain explicit owner approval for production shutdown and configuration removal in Section 10, remove production pilot configuration and verify closed state in Section 10.

## 10. Pause, shutdown, rollback and data preservation

Immediate Operations pause is containment and requires no prior owner approval. Use it immediately for suspected access, privacy, tracking, wrong-guide or service failures. Record the pause and containment time, notify the owners, and complete the approval and change records after containment.

- Use Operations to pause the designated running run. Exact-run access and matching close immediately.
- Confirm active-participant contextual actions and matching return `403`.
- Confirm an already saved trip still opens through the ordinary trip page. Preserve ordinary saved trips, device drafts, account recovery, bookmarks, request history and existing collaboration and walk pilots.
- On a participant withdrawal, record the withdrawal in the registry, stop pilot access for that slot and preserve ordinary saved trips, drafts, bookmarks and requests. If the cohort falls below four, pause immediately and follow the replacement procedure below.
- If a guide is withdrawn during the pilot, show the honest empty or unavailable state. Do not substitute an unrelated guide.
- On session or service instability, pause the run, keep ordinary account recovery available and reschedule after the fault is understood.
- On an accidental tracking concern, confirm `KINNSO_JOURNEY_FLOW_ENABLED=false`, verify both v2 consent and journey-flow rejection, reconcile event counts and keep the run paused until the boundary is verified.

### Replacement after withdrawal

1. Keep sessions stopped. Confirm the withdrawal, preserve its history and obtain explicit approval covering the replacement, protected enrollment access and invitation. Recheck the Section 6.1 enrollment surface. During initial enrollment keep production closed. If production is already configured, keep the same run binding and verify contextual access stays denied while the run is paused or recruiting.
2. Move `paused` to `recruiting` in Operations and confirm the original acceptance start is preserved. While recruiting, add a new required slot for a distinct approved account. Restore four to six current slots and confirm readiness to begin before issuing a code. Never reuse a withdrawn slot or account in that run.
3. Repeat the Section 6.2 protected invitation, claim, current-notice consent and Operations activation sequence. Require the recruiting SQL gate before returning to `running`. Verify the fresh running SQL gate again. Record only aggregate results, times and opaque references.
4. Before initial activation, resume the closed verification and Section 6.3 approval sequence. For an already configured pilot, rerun both Section 6.3 production verifiers and refresh Section 6.4 access and recovery evidence using the existing withdrawal. Confirm denial for the withdrawn account while eligible accounts have access. This check requires no new withdrawal or redeployment. On failure pause or cancel and record the gap. Resume sessions only after all applicable checks pass.

Longer shutdown after the readout:

**STOP: Obtain explicit owner approval for production shutdown and removal of the pilot configuration before any step below.** Record the approval reference, approval time and any prior containment time in the private production record.

1. Remove `KINNSO_TRAVELLER_PILOT_RUN_ID`, `KINNSO_TRAVELLER_PILOT_CITY_IDS` and `pilot` from `KINNSO_ENABLED_CAPABILITIES` in production.
2. Set `KINNSO_JOURNEY_FLOW_ENABLED=false` and `KINNSO_TRIP_INTENT_PUBLIC_ENABLED=false`.
3. Restore the recorded pre-pilot `KINNSO_TRIP_INTENT_LOOP_ENABLED` and `KINNSO_TRIP_GUIDE_MATCHING_ENABLED` values and the recorded unrelated capability list from the private production record.
4. Redeploy the same main commit `<CANDIDATE_SHA>`.
5. Run the closed verification:

```powershell
$CandidateSha = '<CANDIDATE_SHA>'
python scripts/verify-journeys-production.py --expected-sha $CandidateSha
python scripts/verify-traveller-pilot-production.py --base-url https://kinnso-os.vercel.app --state closed
```

Expected result: both commands exit `0` with `PASS`, the guide shelf returns `403`, public pages have no signed-out contextual Plan anchors and v2 consent returns `403 FORBIDDEN` or fail-closed `503 UNAVAILABLE` with `retryable=true`, without a cookie. Require `journey-flow-denial` to pass with `404 NOT_FOUND` and no cookie. Confirm the recorded sitemap and robots hashes remain at baseline and Kinnso.ai and Remix remain live. Confirm the journey-flow event count equals the recorded pre-migration baseline `N` exactly with delta `0`, or is zero exactly when the migration created the table. A drop from a nonzero baseline fails. Confirm saved participant trips and ordinary account data remain available through normal Journeys access. Record the shutdown time and outputs privately.

Rollback and failure handling:

| Event | Response |
| --- | --- |
| Hosted migration mismatch or failure before activation | Stop. Keep the pilot closed. Restore from the recorded provider backup or restore point only with separate explicit authorization. Do not invent restore guarantees. |
| Missing, ambiguous or withdrawn city content | Keep that city closed and resolve the mapping or guide through review. Do not enable real invitations for an unready city. |
| Suspected access leak or wrong-guide match | Pause the designated run immediately. Confirm pilot controls and shelf reads return `403`, then investigate. |
| Guide withdrawn during the pilot | Show the honest empty or unavailable state. Do not substitute an unrelated guide. |
| Session or service instability | Pause the run, keep ordinary account recovery available and reschedule after the fault is understood. |
| Accidental tracking concern | Confirm `KINNSO_JOURNEY_FLOW_ENABLED=false`, check v2 consent and journey-flow rejection, reconcile event counts and pause until the boundary is verified. |
| Production shutdown or configuration removal | Immediate Operations pause for containment requires no new approval. Record the containment time, then obtain explicit owner approval for the longer shutdown or configuration removal and follow the steps above. |
| Application rollback or post-activation deployment change | **STOP: Obtain explicit owner approval for any application rollback or post-activation deployment change after containment.** Pause the pilot immediately through Operations, record the containment time, then with approval restore the recorded last-good application deployment or approved revision and recheck ordinary Journeys recovery. Preserve database data and additive migrations. Never reset, reseed or clear shared data. |

No destructive database rollback is part of ordinary shutdown. Removing the pilot configuration closes access while saved trips, account data, collaboration and walk pilots, request history, bookmarks and device recovery remain intact. Restoring the database from the recorded provider backup or restore point remains a separate explicitly authorized action. No step in this runbook automatically drops, resets, reseeds or broadly cleans the shared database.

## 11. Next-phase decision

Use the private overall group totals, or safe combined categories under the Section 8 disclosure rules, to identify the first repeated blocker and recommend one next action.

Apply these rules in order:

1. Any unresolved safety, privacy, unauthorized-access, unintended-tracking, or data-loss issue receives priority regardless of how many people encountered it. Keep the pilot paused until contained and reviewed.
2. A **first repeated product blocker** is the earliest journey step where the same recorded obstacle caused a stop or material assistance for at least two travellers. If more than one qualifies, choose the earliest step that blocks progress to later steps. A severe single-person guide or privacy defect still follows rule 1.
3. If no step meets rule 2, use the overall totals, recovered-without-help observations, and return behavior to choose between continuing the invite-only pilot or preparing a separate measured release.
4. If missing evidence prevents a reliable choice, report the pilot as inconclusive and do not present a feature as validated.

Use the observed patterns below to guide the next action after applying the rules.

| Observed pattern | Next product work |
| --- | --- |
| Travellers reach Studio but struggle to save, import or reopen a trip | Fix the Studio-to-trip and recovery handoff first. |
| Travellers save trips but receive no useful guide | Turn the observed gaps into reviewed creator assignments and guide coverage. |
| Travellers open useful guides but hesitate at the request step | Improve the request explanation and handoff while keeping bookings request-only. |
| The loop works with limited help and return visits are credible | Prepare a separate measured release and consider a wider city or creator cohort. |

After the chosen improvement is assessed, v2 measurement, additional cities, creator supply automation and agent integrations require separate approved releases. v2 measurement has its own privacy and retention approval. Do not claim conversion rates, revenue, search impact or causal effects from this pilot.

Final handoff:

- Update the private production record with the completion or cancellation result, manual-check outcomes, any immediate containment times, the production shutdown and configuration-removal approval reference and time, any application rollback or deployment-change approval reference and time, final public baseline and next-phase recommendation.
- Update the private observation readout with overall group totals, any safe combined categories, denominators, `NOT_OBSERVED` or unavailable notes, suppression or combining decisions, assistance and recovery findings, first repeated blocker and the recommended next action.
- Confirm `git status --short` is clean on the release branch and no ignored private evidence was force-added. Keep both private records outside Git, the source archive and chat.
