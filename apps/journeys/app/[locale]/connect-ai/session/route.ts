import {failure, reply} from '../../../../lib/api/server';
import {uuid} from '../../../../lib/api/validation';
import {serverClient} from '../../../../lib/supabase/server';

// The shared session endpoint intentionally collapses lookup failures to null.
// Only a confirmed identity change or lost session may erase a local draft.
export async function GET(request: Request) {
  const intent = request.headers.get('X-Kinnso-Intent-Actor');
  if (!uuid(intent)) return failure('AUTH_REQUIRED', 401);
  try {
    const client = await serverClient();
    if (!client) return failure('UNAVAILABLE', 503);
    const {data, error} = await client.auth.getUser();
    if (error) {
      if ((error.status ?? 0) >= 500) return failure('UNAVAILABLE', 503);
      const signedOut = error.status === 401 || error.name === 'AuthSessionMissingError' ||
        ['bad_jwt', 'user_not_found', 'session_not_found', 'session_expired', 'refresh_token_not_found',
          'refresh_token_already_used'].includes(error.code ?? '');
      if (signedOut) return failure('AUTH_REQUIRED', 401);
      return failure('UNAVAILABLE', 503);
    }
    if (data.user === null) return failure('AUTH_REQUIRED', 401);
    if (!data.user?.id) return failure('UNAVAILABLE', 503);
    if (data.user.id !== intent) return failure('AUTH_REQUIRED', 401);

    const facts = await client.rpc('kinnso_actor');
    if (facts.error?.message === 'unauthenticated' && (facts.status ?? 0) < 500) return failure('AUTH_REQUIRED', 401);
    if (facts.error || facts.data?.id !== intent || !Array.isArray(facts.data.roles))
      return failure('UNAVAILABLE', 503);
    return reply({ok:true, data:{id:intent, roles:facts.data.roles.includes('creator') ? ['creator'] : []}});
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
