import { serverClient } from '../supabase/server';
export type Actor = {
  id: string;
  roles: string[];
  merchantMemberships: string[];
  email?: string | null;
  displayName?: string | null;
};

export type CurrentActorState =
  | { status: 'authenticated'; actor: Actor }
  | { status: 'anonymous' }
  | { status: 'unavailable' };

function confirmedUnauthenticated(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const value = error as { name?: unknown; status?: unknown; message?: unknown };
  if (value.name === 'AuthSessionMissingError') return true;
  if (value.status === 400 || value.status === 401 || value.status === 403) return true;
  return typeof value.message === 'string' &&
    /^(?:auth session missing|unauthenticated|not authenticated|invalid jwt|jwt expired)/i.test(value.message.trim());
}

async function settled<T>(work: () => PromiseLike<T>): Promise<T | null> {
  try { return await work(); } catch { return null; }
}

export async function readCurrentActor(): Promise<CurrentActorState> {
  const client = await settled(() => serverClient());
  if (!client) return { status: 'unavailable' };
  const auth = await settled(() => client.auth.getUser());
  if (!auth) return { status: 'unavailable' };
  if (!auth.data?.user) {
    return !auth.error || confirmedUnauthenticated(auth.error)
      ? { status: 'anonymous' } : { status: 'unavailable' };
  }
  const facts = await settled(() => client.rpc('kinnso_actor'));
  if (!facts) return { status: 'unavailable' };
  if (facts.error) {
    return confirmedUnauthenticated(facts.error)
      ? { status: 'anonymous' } : { status: 'unavailable' };
  }
  if (!facts.data || facts.data.id !== auth.data.user.id) return { status: 'unavailable' };
  const metadata = auth.data.user.user_metadata as { full_name?: unknown; name?: unknown } | null;
  const name = [metadata?.full_name, metadata?.name].find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  );
  return {
    status: 'authenticated',
    actor: {
      id: auth.data.user.id,
      roles: facts.data.roles,
      merchantMemberships: facts.data.merchantMemberships,
      email: auth.data.user.email ?? null,
      displayName: name?.trim() ?? null,
    },
  };
}

export async function currentActor(): Promise<Actor | null> {
  const session = await readCurrentActor();
  return session.status === 'authenticated' ? session.actor : null;
}

export async function requireActor(): Promise<Actor> {
  const session = await readCurrentActor();
  if (session.status === 'authenticated') return session.actor;
  throw new Error(session.status === 'anonymous' ? 'AUTH_REQUIRED' : 'UNAVAILABLE');
}
