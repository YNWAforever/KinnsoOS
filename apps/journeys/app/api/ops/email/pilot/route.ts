import { createClient } from '@supabase/supabase-js';
import { apiContext, backendFailure, boundedBody, failure, reply } from '../../../../../lib/api/server';
import { object, uuid } from '../../../../../lib/api/validation';
import { emailProvider, emailServiceKey } from '../../../../../lib/email/provider';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function date(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function parseCommand(input: unknown) {
  const body = object(input, ['action', 'id', 'guideId', 'travellerId', 'creatorId', 'startsOn', 'endsOn', 'expiresAt']);
  if (!uuid(body.id)) throw new Error('INVALID');
  if (body.action === 'revoke' && Object.keys(body).length === 2) {
    return { p_action: body.action, p_id: body.id, p_guide: null, p_traveller: null, p_creator: null,
      p_starts_on: null, p_ends_on: null, p_expires_at: null };
  }
  if ((body.action !== 'check' && body.action !== 'arm') || !uuid(body.guideId) || !uuid(body.travellerId)
    || (body.creatorId !== undefined && !uuid(body.creatorId)) || !date(body.startsOn) || !date(body.endsOn) || body.endsOn < body.startsOn) throw new Error('INVALID');
  if (body.action === 'check' && body.expiresAt !== undefined) throw new Error('INVALID');
  if (body.action === 'arm' && (typeof body.expiresAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(body.expiresAt)
    || !date(body.expiresAt.slice(0, 10)) || !Number.isFinite(Date.parse(body.expiresAt)))) throw new Error('INVALID');
  return { p_action: body.action, p_id: body.id, p_guide: body.guideId, p_traveller: body.travellerId, p_creator: uuid(body.creatorId) ? body.creatorId : null,
    p_starts_on: body.startsOn, p_ends_on: body.endsOn, p_expires_at: typeof body.expiresAt === 'string' ? body.expiresAt : null };
}

function pilotFailure(error: { message: string; code?: string }) {
  if (error.message === 'pilot_not_found') return failure('NOT_FOUND', 404);
  if (error.message === 'invalid_pilot_guide' || error.message === 'invalid_pilot_recipients') {
    return reply({ ok: false, code: 'INVALID', reason: error.message }, 400);
  }
  return backendFailure(error);
}

export async function GET(request: Request) {
  const ctx = await apiContext(request, 'ops');
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);
  const id = new URL(request.url).searchParams.get('id');
  if (id !== null && !uuid(id)) return failure('INVALID', 400);
  const { data, error } = await ctx.client.rpc('kinnso_ops_booking_email_pilot_status', { p_id: id });
  return error ? pilotFailure(error) : reply({ ok: true, data });
}

export async function POST(request: Request) {
  const ctx = await apiContext(request, 'ops', true);
  if (ctx.response) return ctx.response;
  if (!ctx.actor.roles.includes('ops')) return failure('FORBIDDEN', 403);

  let command: ReturnType<typeof parseCommand>;
  try {
    command = parseCommand(await boundedBody(request, 2048));
  } catch {
    return failure('INVALID', 400);
  }
  if (command.p_action !== 'revoke' && !command.p_creator) {
    const { data, error } = await ctx.client.rpc('kinnso_ops_booking_email_pilot_creator', { p_guide: command.p_guide });
    if (error) return pilotFailure(error);
    if (!uuid(data)) return failure('UNAVAILABLE', 503);
    command.p_creator = data;
  }

  if (command.p_action === 'check') {
    const { data, error } = await ctx.client.rpc('kinnso_ops_booking_email_pilot', command);
    if (error) return pilotFailure(error);
    if (data?.eligible !== true) return failure('UNAVAILABLE', 503);
  }

  if (command.p_action !== 'revoke') {
    // Use the worker's server credential and return only account readiness.
    const key = emailServiceKey(process.env);
    const origin = process.env.KINNSO_SUPABASE_URL;
    const provider = emailProvider(process.env);
    if (!key || !origin || provider.name !== 'resend' || !provider.configured
      || !command.p_creator || !command.p_traveller) return failure('UNAVAILABLE', 503);
    try {
      const client = createClient(origin, key, { auth: { autoRefreshToken: false, persistSession: false } });
      const [scope, ...recipients] = await Promise.all([
        client.rpc('kinnso_booking_email_worker_scope'),
        ...[command.p_creator, command.p_traveller].map(id => client.auth.admin.getUserById(id)),
      ]);
      if (scope.error || !['off', 'pilot'].includes(scope.data?.mode)
        || recipients.some(recipient => recipient.error || !recipient.data.user?.email)) return failure('UNAVAILABLE', 503);
    } catch {
      return failure('UNAVAILABLE', 503);
    }
  }
  if (command.p_action === 'check') {
    return reply({ ok: true, data: { eligible: true, workerRecipientsAvailable: true, ...(command.p_creator ? { creatorId: command.p_creator } : {}) } });
  }
  const { data, error } = await ctx.client.rpc('kinnso_ops_booking_email_pilot', command);
  return error ? pilotFailure(error) : reply({ ok: true, data });
}
