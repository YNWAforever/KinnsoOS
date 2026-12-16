# Internal dogfooding and voluntary pilot interest design

**Status:** proposed for owner review
**Date:** 2026-12-17
**Depends on:** [Real traveller learning pilot design](2026-12-16-real-traveller-learning-pilot-design.md), PR #147, and the frozen application revision `596a583753e79a39cf176f27e059910ad4e79a7f`

## 1. Intent

Continue useful validation while no external travellers are available. Give internal staff a disciplined way to find journey problems. Separately, prepare a voluntary, account-based way for future users who discover Journeys to express interest in a future pilot.

These are two distinct kinds of evidence:

- **Internal dogfooding** finds usability, recovery and accessibility problems. It stays labeled internal QA and never counts as a real traveller pilot or as external demand.
- **Voluntary pilot interest** records an authenticated user's explicit wish to be considered for a future pilot. It creates no pilot enrollment, booking, research observation or entitlement to access.

The real traveller pilot remains parked with zero eligible external participants. Production pilot settings and v2 tracking stay off. The existing 415-URL sitemap and search allowlist stay unchanged.

## 2. Current baseline

- Journeys already provides bilingual sign-up and sign-in with email accounts. Account and privacy controls exist in the authenticated workspace.
- The protected preview can run traveller-typed training runs through the existing Operations registry. The completed synthetic rehearsal remains preserved history.
- `session_waitlist` serves empty community-session listings and stores public contact email addresses. It is not a pilot-interest list.
- The earlier agent waitlist was removed. There is no current voluntary traveller-pilot interest record.
- An operational email outbox exists, is disabled by default, and currently supports booking-related messages. It is not an approved general recruitment or marketing channel.
- Production and the stable preview alias remain closed. The staged enrollment deployment has no run binding.
- Existing internal, staff, test and rehearsal accounts cannot satisfy the real-participant requirement.

## 3. Goals

1. Run a bounded internal dogfooding pass on the existing protected traveller flow and record findings consistently.
2. Improve the journey from internal findings with separately reviewed changes.
3. Let a signed-in user explicitly register, change language for, or withdraw future pilot interest.
4. Reuse verified account identity and avoid creating a second standalone contact database.
5. Keep the feature off by default, noindex, outside the sitemap and independent of v2 tracking.
6. Give active Operations members a private read-only roster of current, notice-matched interest for future approved contact.

## 4. Non-goals

- No real traveller run, real invitation, production pilot activation or change to the parked external pilot.
- No automatic enrollment, cohort selection, booking, payment, paid scan or publication.
- No general newsletter, marketing preference center or automated campaign sender.
- No reuse of booking email outbox for recruitment in this phase.
- No new public indexable page, sitemap entry, canonical change, SEO migration or legacy-site change.
- No behavioral tracking of interest signup, v2 consent or claims about demand from internal dogfooding.

## 5. Approaches considered

### Internal dogfooding

| Approach | Benefit | Tradeoff |
| --- | --- | --- |
| **Private facilitated QA sprint using existing preview and a structured private issue log** | Reuses existing software and produces clear findings now | Requires a few internal staff volunteers and manual coordination |
| Build an in-product dogfood feedback widget first | Captures reports in context | Adds storage, moderation and privacy surface before proving the need |
| Rely only on automated tests and disposable-account rehearsal | No staff time required | Gives no independent human impression of clarity, expectation or friction |

**Selected:** private facilitated QA sprint. Add an in-product reporting feature only if the private log proves inadequate.

### Voluntary interest signup

| Approach | Benefit | Tradeoff |
| --- | --- | --- |
| **Account-first opt-in through a bilingual noindex landing page** | Reuses confirmed accounts, avoids duplicate contact storage and gives a clear voluntary choice | A person must create an account before registering interest |
| Email-only waitlist with double opt-in | Lower initial friction and reaches people without accounts | Separate contact store, sender, confirmation delivery, anti-abuse and retention obligations |
| Opt-in buried in account settings only | Smallest implementation | Low discoverability and weak preparation for future users |

**Selected:** account-first opt-in. The landing page explains the future pilot and returns the user through ordinary sign-up or sign-in to an unchecked interest choice. No in-product feedback widget or separate email waitlist is built.

## 6. Track A: Internal dogfooding

### 6.1 Label and cohort

Internal dogfooding uses staff or approved internal test accounts only. Existing staff accounts may be used with informed internal notice, or dedicated internal test accounts may be created for the sprint. Use imaginary trip content. Do not put sensitive personal trips in QA records.

Every report is labeled **internal QA**. It does not count toward:

- real traveller completions or status;
- voluntary interest counts;
- conversion, demand or retention claims;
- the real run's seven manual checks.

The real run remains uncreated.

### 6.2 Environment and run

Create a new synthetic traveller-typed run on the hosted pilot registry only after the owner approves the internal QA sprint. Use the frozen release and data classification `synthetic`. The earlier completed rehearsal record is not edited or reused as the QA run.

Point a protected preview deployment at the internal QA run. Production remains closed and the stable preview alias stays on its approved closed or review configuration. Internal QA access follows the existing protected preview controls. No external invitation is sent.

The facilitator uses imaginary trip titles and notes and avoids submitting external booking requests. Seeing the optional request-only form is sufficient.

### 6.3 Tasks

Cover the same core journey in both languages without treating it as a new research pilot:

1. Start from the reviewed English Singapore entry and the reviewed Hong Kong Traditional Chinese travel answer. Confirm Studio carries over the expected context.
2. Save a device draft, close and reopen it, confirm an account import, reopen the saved trip from My trips and from the device draft.
3. View matching creator guides in the requested language. Confirm relevance and whether the optional request-only action is understandable.
4. Check desktop plus at least one narrow/mobile layout for each language where internal devices permit.
5. Check keyboard focus and applicable screen-reader tools where an internal reviewer has access. Leave unavailable device or accessibility review as `NOT_RUN`.
6. Exercise pause, withdrawal, expired-session recovery and saved-trip access. Pause and withdrawal close pilot controls while ordinary saved content remains usable.
7. Record wording that made a tester unsure what happened next. A facilitator hint is a finding and records whether the tester then recovered unaided.

### 6.4 Severity and exit

| Severity | Meaning | Handling |
| --- | --- | --- |
| `P0` | Access or consent failure, privacy/tracking concern, wrong-city or wrong-language content, data loss, or unsafe/incorrect outcome | Stop the internal pass. Contain and fix before more testing |
| `P1` | Blocks the main journey with no reasonable workaround | Fix before internal QA exit or explicitly record an accepted external-pilot blocker |
| `P2` | Material confusion or assistance needed but a workaround exists | Triage into the first improvement batch or justify deferral |
| `P3` | Minor wording, visual or polish issue | Collect for normal prioritisation |

The internal dogfooding pass exits when P0 and P1 findings for the approved journey are resolved and retested, or when the owner explicitly records remaining blockers. Remaining P2 and P3 items are ranked in the private report. Findings are evidence about usability, not external market validation.

A code change selected from findings is a separate reviewed change with its own tests and preview verification. If it changes the traveller checkout/enrollment path, the real pilot candidate remains `596a5837` until a new candidate is approved with matching rehearsal evidence.

## 7. Track B: Voluntary pilot interest

### 7.1 User experience

The flow is:

```text
Bilingual pilot-interest landing page
  → sign up or sign in with an ordinary account
  → explicit, unchecked opt-in plus explicit language choice
  → current interest status with change or withdraw controls
```

The route is `/{locale}/pilot-interest` for `en` and `zh-HK`. The page uses explicit `noindex, nofollow` metadata, remains outside sitemap membership and is not added to robots allowlists. It explains:

- the future pilot concerns travel planning in Journeys;
- participation is voluntary and separate from ordinary account use;
- the interest notice and how the chosen language will be used;
- registering does not create a pilot slot, invitation, access or guarantee of selection;
- email or direct outreach is governed by the approved contact channel and is not automated by this feature;
- interest can be withdrawn at any time using the control on the page.

Signed-out visitors see the explanation and sign-up or sign-in links with a safe return path to the same localized page. No email is entered into a public pilot-interest form.

After sign-in:

- The opt-in control is unchecked by default.
- The user chooses `en` or `zh-HK` explicitly. The current page locale is page language and does not silently become their preference.
- The page displays the current notice from server-owned approved content. Submitting echoes the displayed notice version and digest, which the server compares with the active approved values.
- The page shows the stored choice and allows changing the language or withdrawing.
- Withdrawal immediately removes current interest. The user may opt in again later with a fresh explicit action and the latest revision.
- If the active notice version or digest changes after an earlier opt-in, the user is shown the new notice and must opt in again. Old interest is not counted as current.

### 7.2 Data and consent

Create one private table, `kinnso_internal.pilot_interest`, with one row per account:

| Column | Meaning |
| --- | --- |
| `user_id uuid primary key` | References `auth.users(id) on delete cascade`. Identity comes from the authenticated session |
| `status text` | `interested` or `withdrawn` |
| `revision bigint` | Monotonic per-account action revision, starting at 1. Used for optimistic concurrency |
| `chosen_language text` | Explicit `en` or `zh-HK` while interested. Cleared on withdrawal |
| `notice_version text` | Interest-notice version accepted for current interest. Cleared on withdrawal |
| `notice_digest text` | Lowercase SHA-256 digest accepted for current interest. Cleared on withdrawal |
| `created_at timestamptz` | First opt-in time |
| `updated_at timestamptz` | Last action time |

An interested row requires language, notice version and notice digest. A withdrawn row requires those three fields to be null and retains only the account reference, withdrawal status, revision and timestamps. This minimal tombstone lets a retried or delayed pre-withdrawal request fail with `409 CONFLICT` instead of silently recreating interest. It also preserves the user's ability to opt in again only through a new explicit action using the current revision. The tombstone is not current interest, is excluded from Operations totals and rosters, and is removed when the account is deleted.

There is no copy of email, name, phone, raw IP, trip content, page-tracking data, marketing source or free-text message in this table. Account email stays in the existing auth system and is visible only to active Operations members through the authorized roster. No full consent timeline or historical chosen languages are kept. Approved notice copy and the privacy record must disclose the minimal withdrawn record before launch.

The interest notice is distinct from:

- ordinary account terms;
- the future real-pilot participation notice;
- the future real-pilot privacy notice;
- v2 journey tracking consent.

An interest opt-in never supplies real-pilot consent. Real enrollment still requires an invitation, current pilot notices and participant acceptance.

Notice copy is displayed from a reviewed bilingual content module with a fixed version and digest. A test hashes canonical notice content and checks the configured digest. Draft notice text remains off by default until the privacy owner approves its final copy and version. Interest cannot be recorded when the notice configuration is absent or inconsistent.

### 7.3 Access and API boundaries

Use narrow authenticated server APIs:

- `GET /api/pilot-interest` returns only the signed-in user's status, revision, chosen language when interested, and the active notice version/digest when the feature is available. A withdrawn status remains readable while the public feature is disabled so the user can still complete or repeat withdrawal. Signed-out requests return `401`.
- `POST /api/pilot-interest` accepts only `{ action: 'join' | 'updateLanguage' | 'withdraw', expectedRevision, language?, noticeVersion?, noticeDigest? }` with bounded JSON and same-origin protection. It derives the user from the session. Clients cannot submit an arbitrary user ID, email or Operations role. For `join` and `updateLanguage`, the server requires the displayed version/digest to equal the current server-owned approved values. Those values are acknowledgement of what was shown, not authority to choose stored notice content.
- `join` accepts `expectedRevision=0` for no row, the current withdrawn revision for a deliberate new opt-in, or the current interested revision for explicit renewal after a notice change. It writes the current approved notice and chosen language. `updateLanguage` requires an interested row at the current revision with the current notice. `withdraw` requires the current interested revision and does not require a valid public notice configuration or enabled public signup. It transitions the caller's row to the minimal withdrawn tombstone. Repeating withdrawal at the resulting revision returns the same withdrawn status. A missing or stale `expectedRevision` returns `409 CONFLICT` without changing state.
- A notice mismatch returns `409 NOTICE_CHANGED` without writing interest. The UI refreshes the notice and requires an explicit opt-in at the current revision.
- `GET /api/ops/pilot-interest` is read-only and requires active Operations access at the database boundary. It returns the current interest roster only when rows match the active notice version and digest. It uses bounded pagination, newest first, and shows account identity needed for approved contact, chosen language, notice version and updated time. No export or automated send action is added.

The table is not directly writable by anon or authenticated clients. Private database functions are executable only by the trusted server role. The Next.js API authenticates the caller, derives the actor from the session and supplies the approved notice values. The functions enforce the actor and active-Operations boundaries again, validate language and notice fields, and are not callable directly with a browser's publishable key. No new general admin role is introduced.

### 7.4 Feature activation and Operations view

Add one off-by-default capability, `pilotInterest`, to the existing capability configuration. Joining or changing language requires the backend, the feature enabled in `KINNSO_ENABLED_CAPABILITIES`, and valid approved notice configuration. Missing or invalid configuration returns `404` for the public signup landing page and refuses `join` and `updateLanguage` without writing data. Withdrawal remains available to an authenticated user who has an interested row, including during a feature outage or notice change.

When disabled, the account-center acquisition shortcut is hidden. An account with an existing interested row still sees a minimal status card with the withdrawal control. When enabled:

- the landing page works independently from the traveller pilot capabilities;
- a small **Pilot interest** card or link appears in the ordinary account area so signed-in users can find it later;
- Operations shows a read-only **Pilot interest** view when both `ops` and `pilotInterest` are connected;
- the view has a short explanation, total count only for current-notice rows, language filter, and paginated account rows. It does not expose withdrawn or stale-notice rows.

Enabling the public feature is a separate deployment/configuration decision after privacy approval and internal testing. This design adds no startup or migration-time enablement.

### 7.5 Contact and pilot separation

The feature stores interest for future approved outreach. It does not send email or notifications. The disabled booking outbox and ordinary booking notifications stay unchanged. Before the public form is enabled, the owner must approve a contact method, sender identity and Operations handling for registered users. Until then, the roster is not treated as a mailing list.

Interest does not create or modify `kinnso_internal.pilot_runs`, invitations, participant rows or entitlements. Operations continues to create any future real run only under the separate approved traveller-pilot process. When real users later volunteer, they still receive the current participation and privacy notices and give separate pilot consent.

### 7.6 Search, analytics and language

- The landing page stays noindex and outside sitemap membership. The existing 415 URLs, canonical and hreflang rules remain unchanged.
- No sitewide promotional banner is added to indexable pages in this phase. The initial discovery path is the landing URL, ordinary account center and approved internal/review links. Broader links from public content require a separate SEO/content decision.
- Interest actions write no `journey_flow_events`, daily counters, discovery events or v2 consent. `KINNSO_JOURNEY_FLOW_ENABLED` stays false and public trip intent stays off.
- English and Hong Kong Traditional Chinese copy use ordinary language labels. The chosen contact language comes from the explicit selection.

## 8. Delivery sequence and gates

### Phase 1: Internal dogfooding

1. Obtain owner approval and a small set of internal staff volunteers or approved internal test accounts.
2. Create the private synthetic internal QA run and bind a protected preview.
3. Run the tasks in Section 6 and capture the private severity-ranked report.
4. Decide which findings merit code changes. Implement those separately with tests and review.
5. Production and the real traveller pilot remain closed.

### Phase 2: Build voluntary interest behind the off default

1. Implement schema and access controls, approved-content configuration contract, user API, bilingual landing/form and Operations read-only roster.
2. Add unit, database, browser, privacy-boundary and sitemap tests. Use synthetic notice fixtures and synthetic accounts only.
   Automated mutations run against an isolated local test project. If the implementation is dogfooded on a hosted preview shared with production, that preview uses a distinct preview-only notice version and dedicated internal QA accounts. Production roster queries include only rows matching the production-approved active notice version, so preview QA rows never appear or count as current production interest.
3. Deploy code with `pilotInterest` absent. Verify disabled state, existing public baseline and unchanged pilot/tracking settings.
4. Dogfood landing, account return, opt-in, language change, notice refresh, withdrawal and roster behavior internally on a protected preview.

### Phase 3: Launch-gated voluntary signup

Only after all gates:

- privacy owner approves the bilingual interest notice, version, digest and retention;
- owner approves the future contact method and Operations handling;
- internal QA has no unresolved P0/P1 issue in the feature;
- code/contracts match and tests pass;
- explicit approval enables `pilotInterest` and its approved notice on production.

Launching the interest form does not activate the real traveller pilot. Future organically registered, consented users can be reviewed for the parked pilot through the separate pilot gates.

## 9. Stop conditions and failure handling

| Event | Response |
| --- | --- |
| Internal tester finds access, consent or tracking failure, wrong guide or data loss | Stop internal pass, pause internal QA run, contain and investigate |
| Interest notice is absent, inconsistent or changed without approval | Keep `pilotInterest` disabled. Refuse `join` and `updateLanguage`. Preserve authenticated withdrawal |
| A user's session is missing or expired | Return `401`, preserve no partial interest and send them to ordinary sign-in |
| Duplicate, out-of-order or retried API action | Unique row plus `expectedRevision`. An old `join` after withdrawal returns `409 CONFLICT` and the client refreshes status. Repeated withdrawal at the current withdrawn revision returns the same status |
| Stored notice no longer matches current notice | Hide from current Operations roster, require fresh explicit opt-in in the UI |
| Withdrawal requested | Transition caller's row to withdrawn, clear language and notice fields, and return ordinary signed-in state without pilot access. Withdrawal remains available when signup is disabled or notice configuration is invalid |
| Internal QA opt-in in shared hosted project | Use preview-only notice version and dedicated internal accounts. Exclude from production roster and totals. Never treat as real interest |
| Unauthorized roster request | Deny at database boundary with no account identifiers in response or logs |
| Interest visible in sitemap, v2 events or pilot entitlements | Treat as a release defect, disable capability and inspect |
| Suspected spam or abuse | Disable capability or add bounded account-level rate control. Do not store raw IP in the interest table |

## 10. Ownership and unresolved inputs

The implementation can be prepared and tested behind the off default before these owner inputs exist:

- named internal dogfooding facilitator and staff participants;
- final bilingual interest notice text, approved version and digest;
- privacy owner approval of retention and wording;
- approved future contact channel, sender and Operations process;
- explicit production enablement approval.

Missing launch inputs keep the capability disabled. They do not block building the schema, APIs, UI, roster and tests with clearly marked synthetic fixtures.

## 11. Delivery scope

Track A adds private operating templates and may produce separately reviewed bug fixes. Track B adds one additive migration, server-owned notice configuration, narrow APIs, a bilingual noindex page, account-center entry and a read-only Operations roster. It requires no changes to payments, booking creation, publishing, editor flows, real pilot registry semantics, legacy sites or indexed content.
