import {cronResult, runLegacyCron} from '../../../../lib/cron/legacy';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function GET(request: Request) {
  return runLegacyCron(request, 'traveller-analytics-retention', async service => {
    // The existing service-only RPC owns the eight-day retention boundary.
    const {error} = await service.rpc('purge_traveller_analytics_events');
    if (error) return cronResult({ok:false, error:'retention failed'}, 500);
    return cronResult({ok:true});
  });
}
