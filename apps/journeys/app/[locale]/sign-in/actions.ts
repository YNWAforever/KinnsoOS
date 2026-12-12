'use server';
import { redirect } from 'next/navigation';
import { serverClient } from '../../../lib/supabase/server';
import {authPath,parseAuthIntent} from '../../../lib/auth/auth-intent';
import {cookies} from 'next/headers';
import {reportAuthFailure} from '../../../lib/auth/failure';
import {RECOVERY_COOKIE} from '../../../lib/auth/recovery';
// Return only a bounded error or the signed-in identity. An invitation can keep
// its proof in memory while Auth sets the session cookies on the same page.
export async function authenticatePassword(form: FormData) {
  const client = await serverClient();
  if (!client) return {error:'unavailable'} as const;
  const email = String(form.get('email') ?? '').trim();
  const password = String(form.get('password') ?? '');
  if (!email || email.length > 254 || !password || password.length > 1024) return {error:'invalid'} as const;
  let result;
  try { result = await client.auth.signInWithPassword({email, password}); }
  catch (error) { return {error:reportAuthFailure('sign-in',error)}; }
  if (result.error) return {error:reportAuthFailure('sign-in',result.error)};
  (await cookies()).delete(RECOVERY_COOKIE);
  return {error:null, actorId:result.data?.user?.id} as const;
}

export async function signIn(form: FormData) {
  const intent = parseAuthIntent(new URLSearchParams({next:String(form.get('next')??'')}),String(form.get('locale')??'en'));
  const result = await authenticatePassword(form);
  if (result.error) redirect(authPath(intent,'sign-in',{error:result.error}));
  redirect(intent.next);
}
export async function signOut() {
  const client = await serverClient();
  if(!client)return {ok:false as const};
  const result=await client.auth.signOut({ scope: 'local' });
  if(!result.error)(await cookies()).delete(RECOVERY_COOKIE);
  return {ok:!result.error};
}
