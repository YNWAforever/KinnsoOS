# Standing up the isolated kinnso-os pilot backend

For the current two-district field pilot, follow the [isolated backend and protected preview procedure](RELEASE_OPERATIONS.md#protected-hosted-rehearsal-for-the-walking-beta). The shared-project deployment below records an earlier synthetic preview.

## The existing-project method (used)

A new project is not required. The four walk migrations were applied to the existing designated project (`scryfkefedzuetfdtrvl`) through the Supabase Management API, which this account's token can use for SQL even though it cannot create projects. The migrations are additive: they add walk tables, functions and publication/event support without changing existing editorial tables.

Two synthetic routes are seeded on that project so the loop can be verified end to end:

- `west-kowloon` (`zh-hk`) and `xinyi` (`zh-tw`) destinations, named with `（合成示範路線）`.
- One published, three-stop Chinese guide per market authored by a synthetic creator named `Kinnso 合成示範路線`.
- One approved publication per walk, attributed to an existing operations admin membership.

The preview deploy carries `KINNSO_DESTINATION_WALKS=true`, both market flags, `KINNSO_WALK_SHOP_NOTES=true` and the capability allow-list (`auth,catalog,trips,bookmarks,creator,merchant,ops,pilot,notifications,telemetry,conversation`) through `apps/journeys/.env.pilot`, which also allows the shared origin explicitly (`KINNSO_PILOT_ALLOW_SHARED=true`). Without the allow-list the operations API correctly reports `503 UNAVAILABLE`.

The hosted operations cycle was verified in a browser against this deployment: sign in as a synthetic admin reviewer, revoke the synthetic walk (the public route immediately falls back to the reviewed pilot), then approve it again through the same form (the credited creator version returns). Reviewer credentials live only in the private network folder.

Acceptance on the protected preview:

```
node apps/journeys/scripts/check-walk-pilot-loop.mjs --origin <preview-url> --pilot \
  --cookie-jar <vercel-cookie-jar> --destinations zh-hk:west-kowloon,zh-tw:xinyi
```

The cookie jar comes from `vercel curl <path> --deployment <preview> -- --header 'x-vercel-set-bypass-cookie: true' --cookie-jar <file>`. Both markets report `walk=approved destination=composed(...)`.

**Visibility and cleanup.** The synthetic destinations and guides are published rows in the shared project, so they can appear in the editorial app's staging pages while the pilot exists. Cleanup removes the synthetic publications, guides, creators, users, destinations and the short-lived review session; the four walk migrations are additive and can stay.

**Funnel.** The synthetic preview keeps its events refused, but measurement no longer needs a new project: a second protected preview is deployed from `apps/journeys/.env.staging`, which sets `KINNSO_SYNTHETIC_RUN=false`, `KINNSO_WALK_ROUTE=true`, the telemetry capability and the project secret key. The walk page offers the measurement choice itself, so a consented `walk_viewed` is recorded while a visit without consent is not. Verified by watching `get_kinnso_walk_metrics` move from 0 to 1 for the consented browser and stay unchanged for the control.

## The new-project method (not used)

A new project would require an account token with project-create permission. The automation below remains available for that path.


The protected `kinnso-os` preview currently reads the shared Remix-Kinnso database, which does not carry the four walk migrations. This runbook creates a separate Supabase project for the pilot and pushes this repository's full migration history into it, which is what a brand-new project needs: the four walk migrations reference base tables and functions from earlier migrations.

## The one manual step

Create a personal access token:

1. Open https://supabase.com/dashboard/account/tokens
2. Generate a token named `kinnso-os-pilot` and copy it once.
3. Save it, with no extra characters, to:

   `C:\Users\laich\Documents\KinnsoOS\.local-private\kinnso-network\supabase-token.txt`

That directory is git-ignored, so the token never enters the repository. Do not paste it in chat.

## What happens after that

From the worktree root:

```
node apps/journeys/scripts/pilot-release.mjs --check
```

The check validates the Supabase CLI, the Vercel CLI, the private deploy tool, the token and the pilot env file without creating anything. With a token present it reports `ready: true`; with the token missing it exits `2` and names the token file.

```
node apps/journeys/scripts/pilot-release.mjs --apply --org-id <org>
```

One command now does the whole pilot release:

1. Provisions `kinnso-os-pilot` in `ap-southeast-1` and pushes all 269 repository migrations (only when `apps/journeys/.env.pilot` does not exist yet).
2. Seeds the synthetic pilot content through the guarded pilot mode (`KINNSO_PILOT_SEED` and `KINNSO_PILOT_ALLOW_REMOTE` must both be on, and the URL must be exactly the declared project) and verifies both markets show approved walks and composed destinations.
3. Stages `git archive HEAD`, deploys the protected preview with `--pilot-env`, waits for the deployment to become ready, and runs `check-walk-pilot-loop.mjs --pilot` for both markets.
4. Prints the preview URL and the acceptance lines. Keys and tokens are never printed.

The individual steps below remain available when a step needs to be inspected or repeated.

### Step by step

```
node apps/journeys/scripts/provision-pilot-backend.mjs --plan
```

The plan command validates the token, lists your organizations and projects, and prints the exact target: project `kinnso-os-pilot`, region `ap-southeast-1` (Singapore), and whether the name is already taken. It creates nothing.

```
node apps/journeys/scripts/provision-pilot-backend.mjs --apply --org-id <org>
```

The apply command, in order:

1. Generates a database password and saves it to `.local-private/kinnso-network/pilot-db-password.txt`.
2. Creates `kinnso-os-pilot` in `ap-southeast-1` and waits up to ten minutes for `ACTIVE_HEALTHY`.
3. Links the repository and runs `supabase db push --linked --include-all`, applying every migration in `supabase/migrations` in filename order (269 files at the time of writing).
4. Reads the project's anon and service-role keys and writes `apps/journeys/.env.pilot` (`KINNSO_SUPABASE_URL`, `KINNSO_SUPABASE_PUBLISHABLE_KEY`, `KINNSO_SUPABASE_SERVICE_ROLE_KEY`, `KINNSO_PILOT_PROJECT_REF`). The file is git-ignored, and the script never prints a key.

If project creation or the migration push fails, the script stops and prints only the last error lines. A half-created project can be deleted from the Supabase dashboard; nothing in this repository changes.

## After provisioning

1. Dry-run the isolated preview deploy: `vercel.cmd env run … -- node shared-pilot-preview.cjs deploy <staged source> --pilot-env apps/journeys/.env.pilot --dry-run`. The bindings must show the new backend host and `KINNSO_DESTINATION_WALKS=true`, with no deployment.
2. Seed the pilot content against that backend with the guarded pilot mode (`KINNSO_PILOT_SEED` and `KINNSO_PILOT_ALLOW_REMOTE` plus the declared ref); it refuses any other remote target.
3. Deploy the protected preview and run `scripts/check-walk-pilot-loop.mjs --origin <preview> --pilot` for both markets.
4. The walk funnel is measured from the separate staging preview (`KINNSO_SYNTHETIC_RUN=false`, `KINNSO_WALK_ROUTE=true`), not from the synthetic preview.

## Safety

Only a new project in your own organization is created. The script never touches the shared Remix-Kinnso backend, never deploys, never promotes to production, and never prints a token, password or key. The token file, the database password file and `.env.pilot` are all local and git-ignored.
