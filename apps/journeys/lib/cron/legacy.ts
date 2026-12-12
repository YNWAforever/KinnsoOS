import {demoModeEnabled} from '../demo-mode';
import {cronAccess} from '../telemetry/cron-auth';
import {telemetryService} from '../telemetry/server';

type LegacyJob = 'travelpayouts-sync' | 'traveller-analytics-retention';
type Service = NonNullable<ReturnType<typeof telemetryService>>;

export function cronResult(body: {ok:true; synced?:number} | {ok:false; error:string}, status = 200) {
  return Response.json(body, {status, headers:{'Cache-Control':'private, no-store'}});
}

/** Remix remains the scheduler until each job is explicitly handed over. */
export async function runLegacyCron(request: Request, job: LegacyJob, work: (service: Service) => Promise<Response>) {
  // Next can dispatch HEAD to GET. A probe must never perform work.
  if (request.method !== 'GET') return new Response(null, {status:405, headers:{Allow:'GET'}});
  const env = process.env;
  const denied = cronAccess(request, env, {allowProductionDeploymentOrigin:true});
  if (denied === 'AUTH_REQUIRED') return cronResult({ok:false, error:'unauthorized'}, 401);
  if (denied || !env.KINNSO_SITE_URL?.startsWith('https://')) return cronResult({ok:false, error:'forbidden'}, 403);

  const sync = job === 'travelpayouts-sync';
  const owner = sync ? env.KINNSO_TRAVELPAYOUTS_SYNC_OWNER : env.KINNSO_TRAVELLER_ANALYTICS_RETENTION_OWNER;
  if (owner !== 'journeys' || env.VERCEL_ENV !== 'production' || env.KINNSO_ENVIRONMENT !== 'production' ||
      demoModeEnabled(env) || env.KINNSO_SYNTHETIC_RUN?.trim().toLowerCase() === 'true') {
    return cronResult({ok:false, error:'disabled'}, 503);
  }

  try {
    // Same approved-origin, capability and server credential checks as the other service jobs.
    const key = env.KINNSO_SUPABASE_SECRET_KEY;
    if (key === 'sb_secret_' || (key && /\s/.test(key))) return cronResult({ok:false, error:'unavailable'}, 503);
    const service = telemetryService();
    if (!service) return cronResult({ok:false, error:'unavailable'}, 503);
    return await work(service);
  } catch {
    return cronResult({ok:false, error:sync ? 'sync failed' : 'retention failed'}, 500);
  }
}
