import {cronResult, runLegacyCron} from '../../../../lib/cron/legacy';
import {fetchActions, syncActions} from '../../../../lib/cron/travelpayouts';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: Request) {
  return runLegacyCron(request, 'travelpayouts-sync', async service => {
    const token = process.env.TRAVELPAYOUTS_API_TOKEN;
    if (!token || !/^[!-~]+$/.test(token)) return cronResult({ok:false, error:'unavailable'}, 503);
    const deadline = AbortSignal.timeout(50_000);
    let actions;
    try {
      actions = await fetchActions(token, AbortSignal.timeout(25_000));
    } catch {
      return cronResult({ok:false, error:'fetch failed'}, 502);
    }
    const synced = await syncActions(service, actions, deadline);
    return cronResult({ok:true, synced});
  });
}
