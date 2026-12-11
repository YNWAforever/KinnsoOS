'use client';
import Link from 'next/link';
import {useEffect, useState} from 'react';
import type {CreatorWalkItem} from '../../lib/walks/creator-routes';
import {useApp} from './ui';

export function CreatorWalkRoutes({actorId, enabled}: {actorId: string; enabled: boolean}) {
 const {t} = useApp();
 const [walks, setWalks] = useState<CreatorWalkItem[] | null>(null);
 useEffect(() => {
  if (!enabled || !actorId) return;
  let active = true;
  fetch('/api/creator/walks', {cache: 'no-store'})
   .then(async response => {
    const body = await response.json();
    if (active && response.ok && body.ok) setWalks(body.data.walks as CreatorWalkItem[]);
   })
   .catch(() => {});
  return () => { active = false; };
 }, [actorId, enabled]);
 if (!walks) return null;
 return <section className="k-card">
  <h2>{t('Walks carrying your version', '使用你版本的路線')}</h2>
  {walks.length === 0
   ? <p>{t('No walk carries your version yet. Operations review decides when a route uses it.', '目前未有路線使用你的版本；路線是否採用由營運核對決定。')}</p>
   : <ul>{walks.map(walk => <li key={`${walk.guideId}:${walk.status}:${walk.approvedAt}`}>
    <p><strong>{walk.title}</strong> · {walk.destinationSlug} · {walk.locale} · {t('version '+walk.guideVersion, '第 '+walk.guideVersion+' 版')}</p>
    <p>{walk.state === 'live'
     ? t('Live: operations approved your published version.', '已生效：營運已核對你發布的版本。')
     : walk.state === 'fallsBack'
      ? t('Falls back to the reviewed route until it is approved again.', '目前回到示範內容，重新核對後才會使用你的版本。')
      : walk.state === 'disabled'
       ? t('Not offered publicly right now: this route or its market is disabled.', '目前未公開提供：此路線或其市場已停用。')
       : t('This approval was revoked.', '此次核對已撤回。')}</p>
    {walk.state === 'live' && walk.metrics && <p className="os-walk-funnel">{walk.metrics.views === 0
     ? t('Last 7 days: no consented walk events yet.', '近 7 日：暫未收到已同意量度的路線事件。')
     : t(`Last 7 days: ${walk.metrics.views} views · ${walk.metrics.sessions} sessions · ${walk.metrics.saves} saves · ${walk.metrics.completed} completed · ${walk.metrics.tripCopies} trip copies`,
       `近 7 日：瀏覽 ${walk.metrics.views} · 工作階段 ${walk.metrics.sessions} · 已儲存 ${walk.metrics.saves} · 完成 ${walk.metrics.completed} · 行程副本 ${walk.metrics.tripCopies}`)}</p>}
    {walk.routeMetrics && walk.routeMetrics.views + walk.routeMetrics.saves > 0 && <p className="os-walk-funnel">{t(`Route totals from before revision attribution (not counted for your version): ${walk.routeMetrics.views} views · ${walk.routeMetrics.saves} saves`,
      `版本歸因前的整條路線總數（不計入你的版本）：瀏覽 ${walk.routeMetrics.views} · 已儲存 ${walk.routeMetrics.saves}`)}</p>}
    {walk.href && <Link href={walk.href}>{t('Open the walk', '開啟路線')}</Link>}
   </li>)}</ul>}
 </section>;
}
