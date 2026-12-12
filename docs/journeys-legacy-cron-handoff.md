# Journeys handoff for the two Remix jobs

**Remix runs both jobs** (`Remix-Kinnso` at `b264c163`, `apps/web/vercel.json`). Keep Remix live. Leave both Journeys owner variables unset and both paths out of the Journeys schedule. The applications share no scheduler lock. A schedule listing alone does not prove execution.

| Daily UTC | Authenticated GET | Journeys production owner variable |
| --- | --- | --- |
| 03:00 | `/api/cron/travelpayouts-sync` | `KINNSO_TRAVELPAYOUTS_SYNC_OWNER` |
| 04:00 | `/api/cron/traveller-analytics-retention` | `KINNSO_TRAVELLER_ANALYTICS_RETENTION_OWNER` |

## Before an approved switch

- Verify `VERCEL_ENV` and `KINNSO_ENVIRONMENT` are `production`, with demo and synthetic runs off. Use the Journeys project’s server-only `CRON_SECRET` (32–1024 characters, no surrounding whitespace). The bearer must arrive on the configured HTTPS `KINNSO_SITE_URL` or exact production `VERCEL_URL`. Keep callbacks, jobs and webhooks out of host redirects.
- Verify the shared `KINNSO_SUPABASE_URL` matches `KINNSO_APPROVED_SUPABASE_ORIGIN` and `KINNSO_LEGACY_AUTH_ORIGIN`. Both jobs use the existing service client, requiring the publishable key, `KINNSO_SUPABASE_SECRET_KEY` and `telemetry` in `KINNSO_ENABLED_CAPABILITIES`. Leave analytics ingestion, payments, paid scans and email settings unchanged.
- Rehearse retention with synthetic records on an isolated schema. Verify service-only `purge_traveller_analytics_events()` removes events and rate limits older than eight days and preserves newer entries. `/api/cron/telemetry-retention` calls a different function.
- For sync, verify the approved Finance account and server-only `TRAVELPAYOUTS_API_TOKEN`. Check program and successful link reads, event upsert privileges and uniqueness on `(network,external_action_id)`. Rehearse a paid action twice with mocked Finance data on an isolated schema. Verify exactly one event, correct local attribution and the expected pending settlement count. The SQL trigger can create a pending settlement. Review this effect before authorizing sync. Link creation and payout execution are separate.

## Transfer one job at a time

1. Record the last successful Remix run. Between daily windows, remove only its schedule, verify the deployed change and wait for outstanding deliveries to finish. Check for other schedulers and prevent old deployments from restoring that schedule.
2. Only then set its owner to `journeys` and deploy that path on Journeys at the original UTC time. Keep health and outbox schedules unchanged. Recheck both projects for exactly one active schedule. Avoid manual runs in the same window.
3. Capture the first scheduled execution time, deployment, HTTP result and aggregate outcome. Expect `200` with `ok:true` and a `synced` count for Finance. Check the resulting aggregates independently. A signed disabled or unconfigured call returns `503`. Investigate any failure before retrying. Ten full Finance pages fail closed. Gaps beyond seven days need separate reconciliation.
4. To roll back, unschedule and disarm the Journeys job first, drain it and check the last committed outcome before restoring only the corresponding Remix schedule. Never replay a purge as a probe.
