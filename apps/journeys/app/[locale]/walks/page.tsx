import Link from 'next/link';
import { enabledPilotPlans, marketLabel } from '../../../lib/walks/plans';
import { readPilotWalk } from '../../../lib/walks/published-walk';
import { readPublicWalks } from '../../../lib/walks/public-walks';
import { authoredLanguage, publicLanguage } from '../../../lib/seo/public-language';
import { walkKitEnabled } from '../../../lib/walks/walk-kit';
import { WalkCatalogue } from '../../travel/WalkCatalogue';

export const metadata = { title: '路線', robots: { index: false, follow: false } };

export default async function WalkCataloguePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const results = await Promise.all(enabledPilotPlans().map(async plan => {
    const result = await readPilotWalk(plan, process.env);
    const href = `/${publicLanguage(plan.locale) ?? plan.locale}/walks/${plan.id}`;
    if (result.state !== 'ready') return { state:result.state, href, title:plan.title } as const;
    const { id, title, stops } = result.walk;
    return { state:'ready', walk:{ id, title, href, market:marketLabel(plan.market), destination:plan.destinationName,
      stops:stops.map(({id, name, legacyId}) => ({id, name, legacyId})) } } as const;
  }));
  // Creator-authored walks appear after the reviewed routes, bounded and independently resolved.
  const language = authoredLanguage(locale);
  const listed = language && (language === 'zh-hk' || language === 'zh-tw')
    ? await readPublicWalks(language, null, process.env).catch(() => []) : [];
  const known = new Set(enabledPilotPlans().map(plan => plan.id));
  const authored = await Promise.all(listed.filter(row => !known.has(row.walkId)).slice(0, 20).map(async row => {
    const href = `/${row.locale}/walks/${row.walkId}`;
    const result = await readPilotWalk({ id: row.walkId, locale: row.locale, destinationSlug: row.destinationSlug }, process.env);
    if (result.state !== 'ready') return { state:result.state, href, title:row.walkId } as const;
    const { id, title, stops } = result.walk;
    return { state:'ready', walk:{ id, title, href, destination:row.destinationSlug,
      stops:stops.map(({id, name, legacyId}) => ({id, name, legacyId})) } } as const;
  }));
  const all = [...results, ...authored];
  const walks = all.flatMap(result => result.state === 'ready' ? [result.walk] : []);
  return <main className="k-page">
    <nav aria-label="目的地"><Link className="k-text-btn" href={`/${locale}/destinations`}>← 目的地</Link></nav>
    <h1>路線</h1>
    {walks.length
      ? <WalkCatalogue walks={walks} kit={walkKitEnabled(process.env)} />
      : all.every(result => result.state === 'missing') && <p>此市場暫未提供可儲存的路線。</p>}
    {all.map(result => result.state === 'unavailable' && <p key={result.href} role="status">
      <Link href={result.href}>{result.title}</Link> 暫時未能載入路線進度。
    </p>)}
  </main>;
}
