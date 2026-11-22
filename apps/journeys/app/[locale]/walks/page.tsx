import Link from 'next/link';
import { enabledPilotPlan } from '../../../lib/walks/plans';
import { publicLanguage, authoredLanguage } from '../../../lib/seo/public-language';
import { SavedWalks } from '../../travel/SavedWalks';

export const metadata = { title: '我的路線', robots: { index: false, follow: false } };

export default async function SavedWalksPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const language = authoredLanguage(locale);
  const plan = language ? enabledPilotPlan(language) : null;
  const walks = plan ? [{
    id: plan.id,
    title: plan.title,
    href: `/${publicLanguage(plan.locale) ?? locale}/walks/${plan.id}`,
    stops: plan.stops.map(stop => ({ id: stop.id, name: stop.name })),
  }] : [];
  return <main className="k-page">
    <nav aria-label="目的地"><Link className="k-text-btn" href={`/${locale}/destinations`}>← 目的地</Link></nav>
    <h1>我的路線</h1>
    {walks.length
      ? <SavedWalks walks={walks} />
      : <p>此市場暫未提供可儲存的路線。</p>}
  </main>;
}
