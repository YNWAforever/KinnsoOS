'use client';
import Link from 'next/link';
import {useEffect, useState} from 'react';
import {subscribeAccountInvalidation} from '../../lib/trips/local-drafts';
import type {Actor} from '../../lib/auth/actor';
import {actorDisplayName, actorInitials, actorRoles, actorWorkspaces, ROLE_LABELS} from '../../lib/account/identity';
import {PilotInterestPanel} from '../[locale]/pilot-interest/PilotInterestPanel';
import {AccountSignOut} from './AccountSignOut';
import {Icon, useApp} from './ui';

const SHORTCUTS: Array<{path:string;en:string;zh:string;icon:string}> = [
  {path:'requests',en:'Requests & payments',zh:'預訂與付款',icon:'calendar'},
  {path:'trips',en:'My trips',zh:'我的行程',icon:'trip'},
  {path:'inbox',en:'Inbox',zh:'通知',icon:'note'},
  {path:'saved',en:'Saved guides',zh:'已收藏攻略',icon:'bookmark'},
];

function SmeOwnerSettingsLink({actorId}: {actorId: string}) {
  const {t,href}=useApp();
  const [owner,setOwner]=useState(false);
  useEffect(()=>{
    let pending: AbortController | null = null;
    let invalidated = false;
    function clear(){
      pending?.abort();
      pending = null;
      setOwner(false);
    }
    async function refresh(){
      if(document.hidden || invalidated) return clear();
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const response = await fetch('/api/merchant', {
          mode:'same-origin', credentials:'same-origin', redirect:'error', cache:'no-store', signal:controller.signal,
          headers:{'X-Kinnso-Intent-Actor':actorId},
        });
        const result = response.ok ? await response.json() : null;
        if(!controller.signal.aborted && !document.hidden) setOwner(result?.ok === true &&
          Array.isArray(result.data) && result.data.some((item: {role?: string} | null) => item?.role === 'owner'));
      } catch {
        if(!controller.signal.aborted) setOwner(false);
      }
    }
    const unsubscribe = subscribeAccountInvalidation(next => {
      if(next !== actorId) {
        invalidated = true;
        clear();
      }
    });
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pagehide', clear);
    window.addEventListener('pageshow', refresh);
    void refresh();
    return ()=>{
      pending?.abort();
      unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pagehide', clear);
      window.removeEventListener('pageshow', refresh);
    };
  },[actorId]);
  return owner ? <Link href={href('merchant/smeassistant')} prefetch={false} data-testid="sme-owner-settings-link">
    <Icon name="lock"/><span>{t('SMEassistant handoff','SMEassistant 私人交接')}</span><Icon name="chevron" size={14}/>
  </Link> : null;
}

export function AccountCenter({actor,pilotInterestEnabled=false}:{actor:Actor|null;pilotInterestEnabled?:boolean}) {
  const {t,href,locale}=useApp();
  if(!actor) {
    return <section className="k-page k-account-center">
      <div className="k-account-guest">
        <p className="k-eyebrow">{t('YOUR KINNSO ACCOUNT','你的 KINNSO 帳戶')}</p>
        <h1>{t('Sign in to keep your plans in one place.','登入後，旅程都集中在這裏。')}</h1>
        <p>{t('Save guides, request dates and follow every booking from one account.','收藏攻略、申請日期，並在同一個帳戶追蹤每項預訂。')}</p>
        <Link className="k-btn primary" href={href('sign-in')+'?next='+encodeURIComponent(href('me'))}>{t('Sign in','登入')}</Link>
      </div>
    </section>;
  }
  const name=actorDisplayName(actor),roles=actorRoles(actor),workspaces=actorWorkspaces(actor);
  return <section className="k-page k-account-center">
    <header className="k-account-hero">
      <span className="k-avatar k-avatar-lg" aria-hidden="true">{actorInitials(actor)}</span>
      <div>
        <p className="k-eyebrow">{t('YOUR KINNSO ACCOUNT','你的 KINNSO 帳戶')}</p>
        <h1>{name}</h1>
        {actor.email&&<p className="k-account-email">{actor.email}</p>}
        {!!roles.length&&<div className="k-account-roles">{roles.map(role=><span key={role}>{t(...ROLE_LABELS[role])}</span>)}</div>}
      </div>
    </header>
    <div className="k-account-sections">
      <section className="k-card" aria-labelledby="account-shortcuts">
        <h2 id="account-shortcuts">{t('Your travel','你的旅程')}</h2>
        <nav className="k-account-shortcuts">
          {SHORTCUTS.map(item=><Link key={item.path} href={href(item.path)}>
            <Icon name={item.icon}/><span>{t(item.en,item.zh)}</span><Icon name="chevron" size={14}/>
          </Link>)}
        </nav>
      </section>
      {!!workspaces.length&&<section className="k-card" aria-labelledby="account-workspaces">
        <h2 id="account-workspaces">{t('Your workspaces','你的工作區')}</h2>
        <nav className="k-account-shortcuts">
          {workspaces.map(link=><Link key={link.role} href={href(link.path)} data-testid="account-workspace">
            <Icon name="spark"/><span>{t(link.en,link.zh)}</span><Icon name="chevron" size={14}/>
          </Link>)}
        </nav>
      </section>}
      <section className="k-card" aria-labelledby="account-data">
        <h2 id="account-data">{t('Privacy & data','私隱與資料')}</h2>
        <nav className="k-account-shortcuts">
          <Link href={href('account/data')}><Icon name="lock"/><span>{t('Export or delete your data','匯出或刪除你的資料')}</span><Icon name="chevron" size={14}/></Link>
          {actor.roles.includes('merchant')&&<SmeOwnerSettingsLink key={actor.id} actorId={actor.id}/>}
          <Link href={href('connect-ai')+'#connections'}><Icon name="spark"/><span>{t('Connected agents','已連接的 AI 助手')}</span><Icon name="chevron" size={14}/></Link>
          <Link href={href('legal/privacy')}><Icon name="info"/><span>{t('Privacy information','私隱資訊')}</span><Icon name="chevron" size={14}/></Link>
          <Link href={href('help')}><Icon name="note"/><span>{t('Help','支援')}</span><Icon name="chevron" size={14}/></Link>
        </nav>
      </section>
    </div>
    <PilotInterestPanel key={actor.id} actorId={actor.id} locale={locale} enabled={pilotInterestEnabled} account/>
    <div className="k-account-signout"><AccountSignOut label={t('Sign out','登出')} redirectTo="home"/></div>
  </section>;
}
