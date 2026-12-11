'use server';
import { redirect } from 'next/navigation';
import { serverClient } from '../../../lib/supabase/server';
import {parseAuthIntent} from '../../../lib/auth/auth-intent';
import {cookies} from 'next/headers';
import {reportAuthFailure} from '../../../lib/auth/failure';
import {RECOVERY_COOKIE} from '../../../lib/auth/recovery';
export async function signIn(form: FormData) {
  const {locale,next} = parseAuthIntent(new URLSearchParams({next:String(form.get('next')??'')}),String(form.get('locale')??'en'));
  const client = await serverClient();
  if (!client) redirect(`/${locale}/sign-in?error=unavailable&next=${encodeURIComponent(next)}`);
  const email = String(form.get('email') ?? '').trim();
  const password = String(form.get('password') ?? '');
  if (!email || email.length > 254 || !password || password.length > 1024) {
    redirect(`/${locale}/sign-in?error=invalid&next=${encodeURIComponent(next)}`);
  }
  let result;
  try { result = await client.auth.signInWithPassword({ email, password }); }
  catch(error) { redirect(`/${locale}/sign-in?error=${reportAuthFailure('sign-in',error)}&next=${encodeURIComponent(next)}`); }
  if (result.error) redirect(`/${locale}/sign-in?error=${reportAuthFailure('sign-in',result.error)}&next=${encodeURIComponent(next)}`);
  (await cookies()).delete(RECOVERY_COOKIE);
  redirect(next);
}
export async function signOut() {
  const client = await serverClient();
  if(!client)return {ok:false as const};
  const result=await client.auth.signOut({ scope: 'local' });
  if(!result.error)(await cookies()).delete(RECOVERY_COOKIE);
  return {ok:!result.error};
}
