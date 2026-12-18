'use client';
import Link from 'next/link';
import {usePathname, useSearchParams} from 'next/navigation';
import {parseGuideStarter} from '../../lib/creators/guide-starter';
import {useEffect, useRef, useState} from 'react';
import type {Actor} from '../../lib/auth/actor';
import {actorDisplayName, actorInitials, actorRoles, actorWorkspaces, ROLE_LABELS} from '../../lib/account/identity';
import {AccountSignOut} from './AccountSignOut';
import {Icon, useApp} from './ui';

/**
 * Account entry point for the connected shell. The server actor is the first
 * source of truth; opening the menu re-checks the live session so an expired
 * or switched account cannot keep showing private links.
 */
export function AccountMenu({actor,onSessionChecked}:{
  actor:Actor|null;
  onSessionChecked?:(session:Actor|null)=>void;
}) {
  const pending=useRef<AbortController|null>(null);
  const {t,href}=useApp(),pathname=usePathname(),
    [open,setOpen]=useState(false),[expired,setExpired]=useState(false),
    [checking,setChecking]=useState(false),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);
  const query=useSearchParams();
  const starter=pathname===href('studio/guides/new') ? parseGuideStarter(query) : null;
  const next=starter ? pathname+'?'+new URLSearchParams({starter:starter.key,lang:starter.locale}) : pathname||'';
  const signInHref=href('sign-in')+'?next='+encodeURIComponent(next);

  useEffect(()=>{
    setExpired(false);
    setOpen(false);
    setChecking(false);
    return ()=>{pending.current?.abort();pending.current=null;};
  },[actor]);

  useEffect(()=>{
    if(!open)return;
    const onPointer=(event:MouseEvent)=>{
      if(panel.current?.contains(event.target as Node)||trigger.current?.contains(event.target as Node))return;
      setOpen(false);
    };
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus();}
    };
    document.addEventListener('mousedown',onPointer);
    document.addEventListener('keydown',onKey);
    return()=>{document.removeEventListener('mousedown',onPointer);document.removeEventListener('keydown',onKey);};
  },[open]);

  const toggle=()=>{
    const opening=!open;
    setOpen(opening);
    // Dismissing the menu must not discard a pending check for this actor.
    if(!opening||pending.current)return;
    const check=new AbortController();
    pending.current=check;
    setChecking(true);
    void fetch('/api/session',{cache:'no-store',signal:check.signal})
      .then(response=>response.ok?response.json():null)
      .then(payload=>{
        if(check.signal.aborted||payload?.ok!==true)return;
        const session=payload.data;
        if(session===null)setExpired(true);
        else if(typeof session?.id!=='string'||!Array.isArray(session.roles))return;
        onSessionChecked?.(session);
      })
      .catch(()=>{})
      .finally(()=>{
        if(pending.current!==check)return;
        pending.current=null;
        setChecking(false);
      });
  };

  if(!actor) {
    return <Link className="k-btn compact k-account-signin" href={signInHref}>{t('Sign in','登入')}</Link>;
  }
  const current=actor,name=actorDisplayName(current),roles=actorRoles(current),workspaces=actorWorkspaces(current);

  return <div className="k-account">
    <button ref={trigger} type="button" className="k-account-trigger" aria-expanded={open} aria-haspopup="dialog" aria-controls="k-account-menu" onClick={toggle} data-testid="account-trigger">
      <span className="k-avatar k-avatar-sm" aria-hidden="true">{actorInitials(current)}</span>
      <span className="k-account-name">{name}</span>
      <Icon name="chevron" size={14}/>
    </button>
    {open&&<div ref={panel} id="k-account-menu" className="k-account-menu" role="dialog" aria-label={t('Your account','你的帳戶')} data-testid="account-menu">
      <div className="k-account-identity">
        <span className="k-avatar" aria-hidden="true">{actorInitials(current)}</span>
        <div>
          <strong>{name}</strong>
          {current.email&&<span className="k-account-email" data-testid="account-email">{current.email}</span>}
          {!!roles.length&&<div className="k-account-roles">{roles.map(role=><span key={role}>{t(...ROLE_LABELS[role])}</span>)}</div>}
        </div>
      </div>
      {expired?<div className="k-account-expired">
        <p>{t('Your session has ended. Sign in again to continue.','登入狀態已結束，請重新登入。')}</p>
        <Link className="k-btn primary" href={signInHref}>{t('Sign in again','重新登入')}</Link>
      </div>:<>
        <nav className="k-account-links" aria-label={t('Account navigation','帳戶導航')}>
          <Link href={href('requests')} onClick={()=>setOpen(false)}><Icon name="calendar" size={17}/><span>{t('Requests & payments','預訂與付款')}</span></Link>
          <Link href={href('inbox')} onClick={()=>setOpen(false)}><Icon name="note" size={17}/><span>{t('Inbox','通知')}</span></Link>
          <Link href={href('me')} onClick={()=>setOpen(false)}><Icon name="user" size={17}/><span>{t('Account settings','帳戶設定')}</span></Link>
        </nav>
        {!!workspaces.length&&<div className="k-account-workspaces">
          <span className="k-account-label">{t('Workspaces','工作區')}</span>
          {workspaces.map(link=><Link key={link.role} className="k-account-workspace" href={href(link.path)} onClick={()=>setOpen(false)} data-testid="account-workspace">
            {t(link.en,link.zh)}<Icon name="arrow" size={14}/>
          </Link>)}
        </div>}
        {checking&&<p className="k-account-checking" role="status">{t('Checking session…','正在檢查登入狀態…')}</p>}
        <div className="k-account-footer">
          <AccountSignOut label={t('Sign out','登出')} redirectTo="home"/>
        </div>
      </>}
    </div>}
  </div>;
}
