# Hourly article reconciliation

Import [the workflow](./drift-sweep.json). On **Reconcile page**, select an HTTP Header Auth credential with header `x-admin-token` and the sync worker's `SYNC_ADMIN_TOKEN`. Set the URL to the worker's `/reconcile` endpoint if this n8n instance restricts access to `$env.APPS_SYNC_URL`.

Each run starts at ID zero. `POST /reconcile?afterId=0` compares up to 100 distinct legacy post IDs in ascending order across MySQL and Supabase. It returns `checked`, `updated`, `withdrawn`, and `nextAfterId`. The workflow supplies the returned cursor on the next request and ends when `nextAfterId` is `null`.

The worker checks current publication state for articles missing from either system, soft-deleted posts, unpublished posts, and live posts newer than their sync timestamp. It reads MySQL again before applying a change and checks for a concurrent republication after a withdrawal. Articles without a legacy post ID are outside the sweep.

A failed page is retried with the same cursor. After retries are exhausted the execution fails. A new hourly or manual execution starts from zero, so a missed run or partial page can be recovered without storing a separate checkpoint. The manual backfill and parity baseline continue to enumerate published source posts.
