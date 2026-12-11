# n8n orchestration

## Environment variables

| Variable | Description |
|----------|-------------|
| `APPS_SYNC_URL` | Base URL of the `apps/sync` service (e.g. `https://sync.kinnso.com`) |
| `SYNC_WEBHOOK_SECRET` | HMAC-SHA256 shared secret used by the legacy publisher and incremental flow |
| `SYNC_ADMIN_TOKEN` | Value of the `x-admin-token` header credential for administrative sync requests |
| Vercel revalidate | Vercel revalidation URL and token for the incremental flow |

## Importing flows

1. In n8n, use **Workflows → Import from file** to import the [hourly reconciliation](./flows/drift-sweep.json). Select the header credential described in the [setup instructions](./flows/drift-sweep.md) and confirm the sync service URL.
2. Build the [incremental webhook](./flows/incremental.md) and [manual backfill](./flows/backfill.md) using their flow specifications.
3. Activate the incremental and hourly reconciliation workflows. Trigger backfill manually.

The sync service owns the read-only legacy MySQL connection and the Supabase client. The hourly workflow calls its administrative HTTP endpoint.
