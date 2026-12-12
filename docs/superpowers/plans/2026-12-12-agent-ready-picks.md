# Agent-ready Picks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let external agents discover published Kinnso travel information and submit private, reviewable traveller and creator proposals.

**Architecture:** Journeys serves a public catalogue over MCP and JSON. Dedicated, revocable authorization and the existing Kinnso account boundary protect a separate private draft path. Existing Studio, booking and publishing permissions remain unchanged.

**Tech Stack:** Next.js App Router, TypeScript, Supabase PostgreSQL, MCP over HTTP and existing Node and browser tests.

**Spec:** [Agent-ready Picks](../specs/2026-12-12-agent-ready-picks-design.md)

## Global Constraints

- Separate the external endpoint from the cookie-based internal MCP service. No sharing session cookies, internal role tools or database credentials with agents.
- No release of private data, secrets, raw editorial exports, unreviewed business offers or copyrighted third-party assets. Keep Remix live, paid providers off and cron ownership unchanged.
- Preserve the seven public languages, English and Hong Kong Chinese account pages, and native search, trips, booking requests and Studio links.
- Test on fixtures and owned temporary services. Configuration gaps must fail closed. Production changes require appropriate release authorization.

## Review Focus

- Public responses must exclude private drafts, unreleased records, provider payloads and other users' identifiers.
- Imports must distinguish localized public paths from internal slugs and flag withdrawals and source conflicts.
- Connecting or switching an account must never authorize an agent for the wrong person.
- Replays after timeouts and retries after revocation cannot create duplicate drafts or leak their contents.
- Imported text and suggested place names do not confer verified status or permission to publish.

### Task 1. Published knowledge and migration

- [ ] Add coverage in `apps/journeys/tests/agent-catalog.test.mjs` for attribution, locale, nonpublic rows, source identity and withdrawal. Run the test and confirm new behavior is missing.
- [ ] Add `apps/journeys/lib/agent-connect/catalog.ts` and a small reviewed reference collection sourced from public Kinnso articles. Reuse the public guide reader. Expose `searchCatalog(kind, query, env)` for the public transport. Show links to the original, supporting more than one language without inventing translations.
- [ ] Extend the existing sync workflow with an offline readiness check in `scripts/kinnso-agent-inventory.mjs` and tests in `scripts/kinnso-agent-inventory.test.mjs`. Track original paths and locale, ID collisions, withdrawn translations and unresolved rights. Never publish a row during a dry run.
- [ ] Run both test suites and inspect the pilot report. Commit only reviewed code and reference data.

### Task 2. Public MCP and portable skills

- [ ] Pin MCP initialization, discovery, strict argument schemas, origin checks, body limits and no private tools in `apps/journeys/tests/agent-mcp.test.mjs`. Verify rejection cases before implementing handlers.
- [ ] Implement `apps/journeys/app/mcp/route.ts`, `app/api/agent-catalog/route.ts` and `lib/agent-connect/protocol.ts`. Both transports use the catalogue contract from Task 1. Include site links and error responses, including when a source is temporarily unavailable.
- [ ] Supply versioned traveller and creator instructions and a portable draft schema. Check that public transports never accept an account cookie as authorization to write. Run MCP client round-trips and commit.

### Task 3. Consent and private proposal delivery

- [ ] Add tests for grant ownership, request binding, same-request replay, expiry, revocation, invalid input, service absence and limits. Run a failing test before the implementation.
- [ ] Define narrow draft contracts in `apps/journeys/lib/agent-connect/draft.ts`. Use explicit authorization with only the draft submission scope. Implement private intake and account management in `app/api/agent-connections` and `app/mcp/inbox`, backed by a scoped, additive SQL migration. Store only credential digests. Bind receipts and audit metadata to the correct owner and grant.
- [ ] Check two isolated accounts, absent configuration, allowed roles, revoked grants and a public client with no authority. Review all migration privileges before committing.

### Task 4. Connect your AI and Studio review

- [ ] Add UI coverage for setup, signed-out entry, permission disclosure, private import, explicit review, discarded changes and switching account. Include English and Hong Kong Chinese.
- [ ] Add `apps/journeys/app/[locale]/connect-ai/page.tsx` and its localized UI. Wire `app/travel/ConnectedHome.tsx` and `app/travel/AccountCenter.tsx`. Show the endpoint, skill options, private draft preview, connection activity and disconnect. Use an owner-confirmed handoff to Studio without automatic publishing.
- [ ] Verify with keyboard, narrow screens, enlarged text and a signed-in fixture. Commit UI changes separately from migration tooling.

### Task 5. Release and evidence

- [ ] Check the source manifest, deployment holds, public endpoint and existing auth/booking/Studio tests. Run `npm run build`, `npm run typecheck`, lint and the unit suite in `apps/journeys`.
- [ ] Review the assembled branch. Verify end-to-end with isolated clients, including a replay and a revoked grant. Record live-source prerequisites separately from green fixture results.
- [ ] Keep production providers, legacy jobs and public indexing untouched. Confirm review and rollout scope before enabling external account access or importing content into production.
