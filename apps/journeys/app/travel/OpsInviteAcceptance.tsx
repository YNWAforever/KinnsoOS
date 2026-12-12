'use client';
import {useEffect,useRef,useState} from 'react';
import {parseOpsInviteHash,parseOpsToken} from '../../lib/ops/team';
import {authFailureMessage} from '../../lib/auth/failure';
import {subscribeAccountInvalidation} from '../../lib/trips/local-drafts';
import {authenticatePassword} from '../[locale]/sign-in/actions';
import {AuthError,AuthSubmit} from '../auth/AuthSubmit';
import {useApp} from './ui';

type Invitation = {token:string; actorId:string|null};

function readInvitation({hash,search}: Location) {
  // Only the deployed Remix form used a single query proof. Never accept both.
  if (new URLSearchParams(search).has('token')) {
    const match = /^\?token=([a-f0-9]{64})$/.exec(search);
    return !hash && match ? parseOpsToken(match[1]) : null;
  }
  try { return parseOpsInviteHash(hash); } catch { return null; }
}

export function OpsInviteAcceptance({actorId,enabled}:{actorId:string|null;enabled:boolean}) {
  const {locale,t}=useApp();
  const [invite,setInvite]=useState<Invitation|null>();
  const [showForm,setShowForm]=useState(false);
  const [busy,setBusy]=useState(false);
  const [accepted,setAccepted]=useState<string|null>(null);
  const [error,setError]=useState('');
  const pending=useRef(false);
  const path='/'+locale+'/ops/accept-invite';
  useEffect(()=>{
    function open() {
      if (!window.location.hash && !window.location.search) {
        // Strict Mode can repeat setup after the address has already been scrubbed.
        setInvite(current=>current?.actorId && current.actorId!==actorId ? null : current ?? null);
        return;
      }
      const token=readInvitation(window.location);
      window.history.replaceState(null,'',path);
      if (pending.current) return;
      setInvite(enabled && token ? {token,actorId} : null);
      setError('');
      setShowForm(false);
      setAccepted(null);
    }
    open();
    window.addEventListener('hashchange',open);
    const off=subscribeAccountInvalidation(next=>{
      if (next !== actorId) {
        setInvite(null);
        setError('');
        setAccepted(null);
      }
    });
    return ()=>{window.removeEventListener('hashchange',open);off();};
  },[actorId,enabled,path]);

  async function authenticate(form:FormData) {
    if (!invite || invite.actorId || actorId || pending.current) return;
    pending.current=true;
    setError('');
    try {
      const result=await authenticatePassword(form);
      if (result.error || !result.actorId) {
        setError(authFailureMessage(result.error ?? 'unavailable',locale,'sign-in'));
        return;
      }
      // The action refreshes the server actor. Keep the proof only for the
      // account that just signed in, never in next, browser storage or a cookie.
      setInvite(current=>current === invite ? {...current,actorId:result.actorId} : null);
    } catch { setError(authFailureMessage('unavailable',locale,'sign-in')); }
    finally { pending.current=false; }
  }

  async function accept() {
    if (!enabled || !actorId || invite?.actorId !== actorId || pending.current || accepted) return;
    pending.current=true;
    setBusy(true);
    setError('');
    try {
      const response=await fetch('/api/ops/invitations/accept',{
        method:'POST',headers:{'Content-Type':'application/json','X-Kinnso-Intent-Actor':actorId},
        body:JSON.stringify({token:invite.token}),cache:'no-store',referrerPolicy:'strict-origin',
      });
      if (!response.ok || !(await response.json()).ok) {
        if ([400,401,403,404,409].includes(response.status)) setInvite(null);
        throw Error('unconfirmed');
      }
      setAccepted(actorId);
      setInvite(null);
    } catch {
      setError(t('Acceptance could not be confirmed. Try again.','未能確認是否已接受邀請，請重試。'));
    } finally {pending.current=false;setBusy(false);}
  }

  const title=<h1>{t('Operations invitation','營運邀請')}</h1>;
  if (!enabled) return <section className="k-page">{title}<p role="status">{t('Invitation acceptance is not connected yet.','邀請接受功能尚未接通。')}</p></section>;
  if (actorId && accepted===actorId) return <section className="k-page">{title}
    <p role="status">{t('Invitation accepted. Your operations access is active.','邀請已接受，你的營運存取權已生效。')}</p>
    <a className="k-btn primary" href={'/'+locale+'/ops?view=team'}>{t('Open operations team','開啟營運團隊')}</a>
  </section>;
  if (invite===undefined) return <section className="k-page">{title}<p role="status">{t('Opening invitation…','正在開啟邀請…')}</p></section>;
  if (!invite || invite.actorId!==actorId) return <section className="k-page">{title}
    <p role="alert">{t('Reopen the original invitation with the invited account. If the link has expired or was revoked, ask the team owner for a new invitation.','請使用受邀帳戶重新開啟原有邀請。如連結已過期或被撤銷，請向團隊擁有人索取新邀請。')}</p>
  </section>;
  if (!actorId) return <section className="k-page">{title}
    <p>{t('Sign in with the email address that received this invitation.','請使用收到此邀請的電郵地址登入。')}</p>
    {!showForm ? <a className="k-btn primary" href={'/'+locale+'/sign-in?next='+encodeURIComponent(path)}
      onClick={event=>{event.preventDefault();setShowForm(true);}}>{t('Sign in to continue','登入後繼續')}</a> :
      <form action={authenticate} className="k-form">
        <label>{t('Email','電郵')}<input name="email" type="email" autoComplete="email" maxLength={254} required/></label>
        <label>{t('Password','密碼')}<input name="password" type="password" autoComplete="current-password" maxLength={1024} required/></label>
        {error && <AuthError message={error}/>}
        <AuthSubmit label={t('Sign in','登入')} busyLabel={t('Signing in…','正在登入…')}/>
        <a href={'/'+locale+'/sign-up?next='+encodeURIComponent(path)}>{t('Create an account','建立帳戶')}</a>
        <a href={'/'+locale+'/forgot-password?next='+encodeURIComponent(path)}>{t('Forgot password?','忘記密碼？')}</a>
      </form>}
  </section>;
  return <section className="k-page">{title}<div className="k-card">
    <p>{t('Accepting adds this signed-in account to the Kinnso operations team with the invited role.','接受後，此登入帳戶會以邀請角色加入 Kinnso 營運團隊。')}</p>
    {error && <AuthError message={error}/>}
    <button className="k-btn primary" disabled={busy} onClick={()=>void accept()}>{busy?t('Accepting…','正在接受…'):t('Accept invitation','接受邀請')}</button>
  </div></section>;
}
