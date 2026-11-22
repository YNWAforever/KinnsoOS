import Link from 'next/link';
import { enabledPilotPlan, reviewedPlans } from '../../../lib/walks/plans';
import { publicLanguage } from '../../../lib/seo/public-language';
import { walkKitEnabled } from '../../../lib/walks/walk-kit';
import { WalkCatalogue } from '../../travel/WalkCatalogue';

export const metadata = { title: '路線', robots: { index: false, follow: false } };

const marketLabel = (locale: string) => locale === 'zh-tw' ? '台北' : '香港';

export default async function WalkCataloguePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const enabled = reviewedPlans().filter(plan => enabledPilotPlan(plan.locale));
  const walks = enabled.map(plan => ({
    id: plan.id,
    title: plan.title,
    market: marketLabel(plan.locale),
    href: `/${publicLanguage(plan.locale) ?? plan.locale}/walks/${plan.id}`,
    stops: plan.stops.map(stop => ({ id: stop.id, name: stop.name })),
  }));
  return <main className="k-page">
    <nav aria-label="目的地"><Link className="k-text-btn" href={`/${locale}/destinations`}>← 目的地</Link></nav>
    <h1>路線</h1>
    {walks.length
      ? <WalkCatalogue walks={walks} kit={walkKitEnabled(process.env)} />
      : <p>此市場暫未提供可儲存的路線。</p>}
  </main>;
}
