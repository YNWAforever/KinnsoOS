'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {useApp,Icon} from './ui';
import {PicksHero, PicksSearch} from './PicksHero';
import {PicksGallery} from './PicksGallery';
import {trips} from '../../lib/trips/repository';
import type {CatalogResult} from '../../lib/catalog';
import type {Actor} from '../../lib/auth/actor';
import {actorDisplayName,actorWorkspaces} from '../../lib/account/identity';
import {homeSummaryFromReads,type HomeSummary} from '../../lib/account/home-summary';
import {subscribeAccountInvalidation} from '../../lib/trips/local-drafts';

type LatestTrip = {id: string; title: string};

async function readJson(path: string) {
  try {
    const response = await fetch(path, {cache: 'no-store'});
    const body: unknown = await response.json().catch(() => null);
    return {status: response.status, body};
  } catch {
    return {status: 0, body: null};
  }
}

export function ConnectedHome({actor}:{actor:Actor|null}) {
  const {t,href,locale}=useApp(),
    [catalog,setCatalog]=useState<CatalogResult|null>(null),
    [retry,setRetry]=useState(0),
    [latest,setLatest]=useState<LatestTrip|null>(null),
    [summary,setSummary]=useState<HomeSummary|null>(null),
    [sessionExpired,setSessionExpired]=useState(false);
  const actorId=actor?.id??null, name=actorDisplayName(actor), workspaces=actorWorkspaces(actor);

  useEffect(()=>{
    let active=true;
    const controller=new AbortController();
    setCatalog(null);
    fetch('/api/catalog',{cache:'no-store',signal:controller.signal,headers:{'x-kinnso-catalog-language':locale}})
      .then(response=>response.json())
      .then(result=>{if(active)setCatalog(result as CatalogResult)})
      .catch(()=>{if(active)setCatalog({status:'error',code:'UNAVAILABLE'})});
    return()=>{active=false;controller.abort()};
  },[locale,retry]);

  useEffect(()=>{
    if(!actorId) {
      setLatest(null);
      setSummary(null);
      setSessionExpired(false);
      return;
    }
    let active=true;
    const unsubscribe=subscribeAccountInvalidation(next=>{
      if(next!==actorId){
        active=false;
        setLatest(null);
        setSummary(null);
        setSessionExpired(false);
      }
    });
    void (async()=>{
      const [requestRead,upcomingRead,inboxRead,tripRead]=await Promise.all([
        readJson('/api/booking-requests'),
        readJson('/api/booking-requests/upcoming'),
        readJson('/api/inbox'),
        trips.list(undefined,actorId),
      ]);
      if(!active)return;
      const expired=[requestRead,upcomingRead,inboxRead].some(read=>read.status===401)||(!tripRead.ok&&tripRead.code==='AUTH_REQUIRED');
      setSessionExpired(expired);
      setSummary(expired?null:homeSummaryFromReads(requestRead.body,upcomingRead.body,inboxRead.body));
      setLatest(tripRead.ok&&tripRead.data?.items?.length?{id:tripRead.data.items[0].id,title:tripRead.data.items[0].title}:null);
    })();
    return()=>{active=false;unsubscribe();};
  },[actorId]);

  const attention=summary?[
    summary.paymentDue?{key:'payment',count:summary.paymentDue,label:t('Payment due','待付款'),path:'requests',icon:'clock'}:null,
    summary.pending?{key:'pending',count:summary.pending,label:t('Waiting for a creator','等待創作者回覆'),path:'requests',icon:'calendar'}:null,
    summary.unread?{key:'inbox',count:summary.unread,label:t('Unread notifications','未讀通知'),path:'inbox',icon:'note'}:null,
  ].filter(Boolean) as Array<{key:string;count:number;label:string;path:string;icon:string}>:[];

  return <div className="k-home k-home-v2 picks-home">
    <PicksHero locale={locale} explore={t('Explore','探索')} title={actor
      ? t('Welcome back, '+name+'.','歡迎回來，'+name+'。')
      : t('Travel with someone who knows the place.','跟著熟悉當地的人旅行。')}
      intro={t('Explore published guides, request your dates and plan your trip.','瀏覽創作者的攻略，申請預約日期，規劃你的旅程。')}>
      <PicksSearch locale={locale} label={t('City, country or interest','城市、國家或興趣')}
        placeholder={t('City or interest','城市、國家或興趣')}
        submit={t('Find guides','尋找攻略')} maxLength={120}/>
      <div className="picks-hero-actions">
        <Link className="picks-studio" href={href('workroom/plan')}>{t('Plan with Studio','用 Studio 規劃行程')}<Icon name="arrow" size={16}/></Link>
        <Link className="picks-connect-ai" href={href('connect-ai')}><Icon name="spark" size={17}/>{t('Connect your AI','連接你的 AI 助手')}</Link>
      </div>
    </PicksHero>
    {latest && <Link className="k-home-continue" href={href('trips/'+latest.id)}>
      <span className="k-home-continue-icon" aria-hidden="true"><Icon name="trip"/></span>
      <span><small>{t('CONTINUE WHERE YOU LEFT OFF','繼續上次的旅程')}</small><strong>{latest.title}</strong></span>
      <Icon name="arrow" size={16}/>
    </Link>}

    {actor&&<section className="k-home-attention" aria-labelledby="home-attention-title">
      <div className="k-section-title">
        <div><h2 id="home-attention-title">{t('Next up','接下來')}</h2></div>
        <Link className="k-text-btn" href={href('requests')}>{t('All requests','所有預訂')}<Icon name="arrow"/></Link>
      </div>
      {sessionExpired?<div className="k-home-expired" role="alert">
        <p>{t('Your session has ended. Sign in again to see your requests.','登入狀態已結束，請重新登入以查看預訂。')}</p>
        <Link className="k-btn primary" href={href('sign-in')+'?next='+encodeURIComponent(href(''))}>{t('Sign in again','重新登入')}</Link>
      </div>:summary===null?<p className="k-home-loading" role="status">{t('Loading your next steps…','正在載入接下來的事項…')}</p>:attention.length===0&&!summary.upcoming?<div className="k-home-clear">
        <span aria-hidden="true"><Icon name="check"/></span>
        <p>{t('Nothing needs your attention.','目前沒有需要注意的事項。')}</p>
        <Link className="k-text-btn" href={href('explore')}>{t('Browse guides','瀏覽攻略')}<Icon name="arrow"/></Link>
      </div>:<div className="k-home-attention-grid">
        {attention.map(item=><Link key={item.key} className="k-home-attention-card" href={href(item.path)}>
          <Icon name={item.icon}/><strong>{item.count}</strong><span>{item.label}</span><Icon name="chevron" size={14}/>
        </Link>)}
        {summary.upcoming&&<Link className="k-home-attention-card wide" href={href('requests')}>
          <Icon name="calendar"/><strong>{summary.upcoming.guideTitle}</strong><span>{t('Starts '+summary.upcoming.startsOn,'出發日期 '+summary.upcoming.startsOn)}</span><Icon name="chevron" size={14}/>
        </Link>}
      </div>}
    </section>}

    {!!workspaces.length&&<section className="k-home-workspaces" aria-labelledby="home-workspaces-title">
      <div className="k-section-title"><div><h2 id="home-workspaces-title">{t('Your workspaces','你的工作區')}</h2></div></div>
      <div className="k-home-workspace-grid">{workspaces.map(link=><Link key={link.role} className="k-home-workspace-card" href={href(link.path)}>
        <Icon name="spark"/><span>{t(link.en,link.zh)}</span><Icon name="arrow" size={15}/>
      </Link>)}</div>
    </section>}

    <section className="k-home-guides" aria-labelledby="home-guides-title">
      <div className="k-section-title">
        <div><h2 id="home-guides-title">{t('Explore creator picks','探索創作者精選')}</h2></div>
        <Link className="k-text-btn" href={href('explore')}>{t('Explore all','探索全部')}<Icon name="arrow"/></Link>
      </div>
      {catalog===null?<div className="k-home-guide-skeleton" aria-hidden="true">{[0,1,2].map(index=><div key={index} className="k-guide-skeleton"/>)}</div>:
        catalog.status==='ready'?catalog.items.length?<PicksGallery key={locale} locale={locale} guides={catalog.items}/>:<div className="k-home-empty">
          <p>{t('No published guides yet.','暫未有已發布攻略。')}</p>
          {actor?.roles.includes('creator')?<Link className="k-btn" href={href('studio/guides/new')}>{t('Write the first guide','撰寫第一篇攻略')}</Link>:<Link className="k-btn" href={href('for-creators')}>{t('Publish a guide','發布攻略')}</Link>}
        </div>:<div className="k-home-empty">
          <p role="status">{catalog.status==='unconfigured'?t('Published content is not connected yet.','正式內容尚未接通。'):t('Published guides could not be loaded.','未能載入已發布攻略。')}</p>
          {catalog.status==='error'&&<button className="k-btn" onClick={()=>setRetry(value=>value+1)}>{t('Retry','重試')}</button>}
        </div>}
    </section>

    {!actor && <div className="picks-join">
      <Link className="k-text-btn" href={href('for-creators')}>{t('Become a creator','成為創作者')}<Icon name="arrow" size={15}/></Link>
      <Link className="k-text-btn" href={href('sign-in')+'?next='+encodeURIComponent(href('trips'))}>{t('Sign in to plan','登入後規劃行程')}<Icon name="arrow" size={15}/></Link>
    </div>}

    <section className="k-record-banner">
      <div className="k-banner-icon"><Icon name="camera" size={36}/></div>
      <div><p className="k-eyebrow">{t('KEEP THE LITTLE THINGS.','記住旅途的小事。')}</p><h2>{t('A photo. A note. A place worth remembering.','一張照片、一句筆記，記住值得的地方。')}</h2><p>{t('Start with a small moment. Put your journey together later.','隨手記下一刻，再慢慢整理成旅程。')}</p></div>
      <Link className="k-btn light" href={href('record')}>{t('Record a moment','記錄這一刻')}<Icon name="plus"/></Link>
    </section>
  </div>;
}
