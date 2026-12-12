import 'server-only';
import { createHmac } from 'node:crypto';
import { createClient, isAuthSessionMissingError } from '@supabase/supabase-js';
import { boundedBody, failure, reply } from '../../../../lib/api/server';
import { sameOrigin, uuid } from '../../../../lib/api/validation';
import { backendTarget } from '../../../../lib/contracts/capabilities';
import { actionAvailable, registrationOpen } from '../../../../lib/public-actions/policy';
import { parseSubmission, submissionIp } from '../../../../lib/public-actions/validation';
import { serverClient } from '../../../../lib/supabase/server';

const unavailable = () => failure('UNAVAILABLE', 503);
const rateLimited = () => reply({ ok: false, code: 'RATE_LIMITED' }, 429);
const accepted = () => reply({ ok: true });
type Visitor = NonNullable<Awaited<ReturnType<typeof serverClient>>>;
type Submission = ReturnType<typeof parseSubmission>;

async function submitEnquiry(client: Visitor, input: Extract<Submission, { name: string }>, ip: string) {
  const expiry = Math.floor(Date.now() / 1000) + 120;
  const signature = createHmac('sha256', process.env.ENQUIRY_SUBMISSION_SECRET!)
    .update(ip + '\n' + expiry).digest('hex');
  // The RPC validates the attestation, charges the enquiry bucket and checks
  // active/public target eligibility in the same transaction as the insert.
  const result = await client.rpc('submit_enquiry', {
    p_type: input.action,
    p_creator_id: input.action === 'creator_collab' ? input.targetId : null,
    p_merchant_profile_id: input.action === 'merchant_contact' ? input.targetId : null,
    p_name: input.name, p_email: input.email, p_message: input.message,
    p_ip: ip, p_max_requests: 5, p_window_seconds: 3600,
  }).setHeader('x-kinnso-enquiry-attestation', 'v1.' + expiry + '.' + signature)
    .abortSignal(AbortSignal.timeout(8000));
  if (result.error?.message === 'enquiry_rate_limited') return rateLimited();
  if (result.error) return unavailable();
  if (result.data === null) return failure('NOT_FOUND', 404);
  return uuid(result.data) ? accepted() : unavailable();
}

async function register(client: Visitor, input: Extract<Submission, { action: 'rsvp' | 'waitlist' }>, ip: string) {
  // Keep the deployed sessions quota shared across RSVP and waitlist, including Remix.
  const limit = await client.rpc('check_and_increment_rsvp_rate_limit', {
    p_ip: ip, p_max_requests: 10, p_window_seconds: 3600,
  }).abortSignal(AbortSignal.timeout(8000));
  if (limit.error || typeof limit.data !== 'boolean') return unavailable();
  if (!limit.data) return rateLimited();

  const { data: { user }, error } = await client.auth.getUser();
  if (error && (!isAuthSessionMissingError(error) || user)) return unavailable();
  if (user) {
    const actor = await client.rpc('kinnso_actor');
    if (actor.error || !uuid(user.id) || actor.data?.id !== user.id) return failure('FORBIDDEN', 403);
  }
  const identity = { email: input.email, user_id: user?.id ?? null };
  if (input.action === 'rsvp') {
    const session = await client.from('community_sessions').select('id,status,starts_at,duration_minutes')
      .eq('id', input.targetId).abortSignal(AbortSignal.timeout(8000)).maybeSingle();
    if (session.error) return unavailable();
    const row = session.data;
    if (!row || row.id !== input.targetId || !registrationOpen(row.status, row.starts_at, row.duration_minutes)) {
      return failure('NOT_FOUND', 404);
    }
    const result = await client.from('session_rsvps').insert({ session_id: input.targetId, ...identity })
      .abortSignal(AbortSignal.timeout(8000));
    return result.error && result.error.code !== '23505' ? unavailable() : accepted();
  }

  // Only a completely empty public listing offers the waitlist. Recheck before
  // constructing the one privileged writer allowed by docs/contracts/session-waitlist.md.
  const listing = await client.from('community_sessions').select('id')
    .or('status.in.(scheduled,live),and(status.eq.ended,replay_url.not.is.null)')
    .limit(1).abortSignal(AbortSignal.timeout(8000));
  if (listing.error || !Array.isArray(listing.data)) return unavailable();
  if (listing.data.length) return failure('NOT_FOUND', 404);
  const target = backendTarget(process.env);
  const key = process.env.KINNSO_SUPABASE_SECRET_KEY || process.env.KINNSO_SUPABASE_SERVICE_ROLE_KEY;
  if (!target || !key) return unavailable();
  const service = createClient(target.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url, options) => fetch(url, { ...options, redirect: 'error', cache: 'no-store' }) },
  });
  const result = await service.from('session_waitlist').insert({ ...identity, locale: input.locale })
    .abortSignal(AbortSignal.timeout(8000));
  return result.error && result.error.code !== '23505' ? unavailable() : accepted();
}

export async function POST(request: Request) {
  if (!sameOrigin(request, process.env.KINNSO_SITE_URL)) return failure('FORBIDDEN', 403);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return failure('INVALID', 400);
  }
  let input: Submission;
  try {
    input = parseSubmission(await boundedBody(request, 24_576));
  } catch {
    return failure('INVALID', 400);
  }
  try {
    if (!actionAvailable(input.action, process.env)) return unavailable();
    const ip = submissionIp(request.headers);
    if (!ip) return unavailable();
    const client = await serverClient();
    if (!client) return unavailable();
    return 'name' in input ? await submitEnquiry(client, input, ip) : await register(client, input, ip);
  } catch {
    // No backend errors, duplicate details or contact data in responses or logs.
    return unavailable();
  }
}
