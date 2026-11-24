import Link from 'next/link';
import { enabledPilotPlans } from '../../../lib/walks/plans';
import { publicLanguage } from '../../../lib/seo/public-language';
import { walkKitEnabled } from '../../../lib/walks/walk-kit';
import { WalkCatalogue } from '../../travel/WalkCatalogue';

export const metadata = { title: '路線', robots: { index: false, follow: false } };

const marketLabel = (market: string) => market === 'TW' ? '台北' : '香港';

export default async function WalkCataloguePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const walks = enabledPilotPlans().map(plan => ({
    id: plan.id,
    title: plan.title,
    market: marketLabel(plan.market),
    destination: plan.destinationName,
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
