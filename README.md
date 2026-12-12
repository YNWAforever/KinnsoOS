# KinnsoOS

Develop new Kinnso product features on branches from this repository's `main`. The public application is Journeys in `apps/journeys`. Share [kinnso-os.vercel.app](https://kinnso-os.vercel.app/zh-HK) with users.

The same pnpm/Turborepo workspace contains the editorial site in `apps/web`, the workers, shared services and database migrations. Maintain editorial article links here while their destinations move to Journeys.

Start with the [architecture and risk map](ARCHITECTURE.md) and the [run, test and deploy guide](docs/DEVELOPMENT.md). The guide separates credential-free checks from guarded connected acceptance.

| Workspace | Purpose |
| --- | --- |
| `apps/journeys` | Journeys layout, traveller auth, catalog, bookmarks, trips, guide adoption, media and shares |
| `apps/web` | Existing Kinnso site, creator publishing, merchant/operations flows, service boundaries and media verification |
| `apps/scan`, `apps/sync` | Existing worker entry points |
| `apps/e2e` | Existing Kinnso browser regression suites |
| `packages/*` | Database types, scan, sync, honesty and parity modules |
| `supabase` | Single ordered migration history and synthetic local fixtures |

## Install and run

Use Node >=22.13.0 and the pinned `pnpm@11.6.0` (`corepack enable`). Run `pnpm install --frozen-lockfile`. The root lockfile is authoritative for this workspace. The npm lockfile in `apps/journeys` supports that application's standalone corresponding-source archive.

`pnpm dev` starts Journeys on port 3000; `pnpm dev:web` starts the original site on port 3001. Configure each app's ignored `.env.local` using its `.env.example`. Point both applications at the same explicitly approved Supabase identity/data for the environment. Separate hosts authenticate independently. Consolidating source does not create cross-origin SSO.

Database types are a generated, ignored build input. Before checking or building the whole workspace, configure `apps/web/.env.test` for the approved isolated local stack and set `KINNSO_LOCAL_STACK_DIR` to its verified Supabase work directory. Run `pnpm db:types`. The generator checks the local URL, project, Docker label and work-directory identity; it never resets or migrates a database. CI generates these types from its own migration-built local stack. Do not use production credentials or a cloud URL for this command.

On Windows, if the pinned Supabase CLI cannot open the Docker Desktop pipe, set `SUPABASE_CLI_BINARY_OVERRIDE` to the absolute path of an installed Supabase CLI 3.4.0 executable and run the same `pnpm db:types` command against a v3-compatible local stack directory. The generator reads explicit SQL `DEFAULT NULL` arguments from the verified database and writes the result to this checkout.

The pre-existing isolated development target is `kinnsoos-b1-20261002`, API `http://127.0.0.1:58421`, container `supabase_db_kinnsoos-b1-20261002`. CI uses its disposable `kinnso-v3` stack at port 54421 and requires `CI=true`. Starting/resetting any existing target remains a separate explicit operation; installing dependencies does not start or modify a database.

## Verify

- `pnpm test` / `npm test`: tooling tests and all workspace test scripts. Live integration suites require their guarded local environment.
- `pnpm typecheck` / `npm run typecheck`: every workspace's TypeScript checks.
- `pnpm build` / `npm run build`: both Next.js production builds; safe flags and approved per-app environments are required.
- `pnpm lint`: repository, Journeys and original-site lint checks; see [Journeys lint](apps/journeys/README.md#lint).
- `pnpm test:integration`, `pnpm test:e2e`: guarded Journeys integration and browser suites.
- `pnpm --filter @kinnso/e2e e2e --config playwright.r7-10.config.ts`: original-site browser regression suite.
- `pnpm source:pack`: the allowlisted Journeys corresponding-source archive.

`node scripts/isolated-rehearsal.mjs` creates a fresh local database under an ignored `.local-private/rehearsals` directory. Add `--baseline <migration version>` to rehearse from a historical checkpoint present in the current source; omitting it uses `20260823090000`. It checks that ports 59420–59422 are free, uses a unique project identity, then verifies the source baseline upgrade and a clean rebuild of all current migrations. An existing synthetic identity must survive the upgrade. The runner rejects linked projects, mismatched Docker identities and other work directories before resetting. It stops only its own database and retains its volume and private evidence for inspection; the development and preview stacks continue running. Replaying source migrations does not establish equality with a live schema or satisfy live backup/rollback acceptance.

## Website and deployment roots

The public Vercel project is `kinnso-os`. The existing `remix-kinnso-web.vercel.app` address serves a separate build from `YNWAforever/Remix-Kinnso`. Its published links and existing browser data still need a working destination. Track each route in the [legacy route inventory](docs/legacy-route-matrix.json).

For editorial previews, build `apps/web` from the same KinnsoOS revision as Journeys and supply migration-matched generated database types. Use each project's approved environment and auth callbacks. The scan worker uses `apps/scan/Dockerfile` with this repository as its build context.

For the Journeys Vercel project, set Root Directory to `apps/journeys` and include source files outside that directory for the workspace lockfile. Its `vercel.json` explicitly installs the pinned pnpm version with a frozen lockfile, since an older automatically selected pnpm cannot consume this lockfile. Keep capability configuration absent until the deployment has an approved Supabase environment. A preview with unavailable capabilities is a layout/build check, not persisted-flow staging acceptance. A rollback to the earlier single-app repository layout must also restore the Vercel Root Directory to the repository root.

No production project, DNS, database or payment capability is switched by this source consolidation. The existing deployed site stays on its current deployment until a separately approved cutover. Booking/payment capability gates remain enforced. Live acceptance and migration rehearsals must be completed against an explicitly approved target before cutover.

## Source boundaries

The source was consolidated from the current Journeys implementation and the `YNWAforever/Remix-Kinnso` service implementation. Their executable code, tests, configuration and migrations are here. Credentials, original implementation packs, private reports/audit evidence, generated full database type dumps, dependency folders and build output are excluded. Local evidence remains ignored.

Journeys retains its GPL-3.0 license and AdventureLog/source attribution in `apps/journeys/LICENSE` and `apps/journeys/docs/SOURCE_PROVENANCE.md`. Keep the existing corresponding-source download and per-file notices. Repository consolidation does not resolve the outstanding third-party content-rights gate.
