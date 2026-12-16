import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../lib/api/server';
import { parsePilotInterestAction, projectPilotInterestState } from '../../../lib/pilot-interest/contracts.ts';
import {
  acceptPilotInterest, activePilotInterestNotice, readPilotInterest, withdrawPilotInterest,
} from '../../../lib/pilot-interest/repository.ts';

export async function GET(request: Request) {
  try {
    const ctx = await apiContext(request, 'auth', false, { observe: false });
    if (ctx.response) return ctx.response;
    const result = await readPilotInterest(ctx.actor.id);
    if (result.error) return backendFailure(result.error);
    return reply({ ok: true, data: projectPilotInterestState(result.data, activePilotInterestNotice()) });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await apiContext(request, 'auth', true, { observe: false });
    if (ctx.response) return ctx.response;

    const body = await boundedBody(request, 4096).catch(() => null);
    const action = parsePilotInterestAction(body);
    if (!action) return failure('INVALID', 400);

    if (action.action === 'withdraw') {
      const result = await withdrawPilotInterest(ctx.actor.id, action.expectedRevision);
      if (result.error) return backendFailure(result.error);
      return reply({ ok: true, data: projectPilotInterestState(result.data, activePilotInterestNotice()) });
    }

    const notice = activePilotInterestNotice();
    if (!notice) return failure('UNAVAILABLE', 503);
    if (action.noticeVersion !== notice.version || action.noticeDigest !== notice.digest) {
      return failure('NOTICE_CHANGED', 409);
    }

    const result = await acceptPilotInterest(ctx.actor.id, action, notice);
    if (result.error) return backendFailure(result.error);
    return reply({ ok: true, data: projectPilotInterestState(result.data, notice) });
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
