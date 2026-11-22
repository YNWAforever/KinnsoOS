import Link from 'next/link';
import { enabledPilotPlan, reviewedPlans } from '../../../lib/walks/plans';
import { publicLanguage, authoredLanguage } from '../../../lib/seo/public-language';
import { SavedWalks } from '../../travel/SavedWalks';

export const metadata = { title: '我的路線', robots: { index: false, follow: false } };

const marketLabel = (locale: string) => locale === 'zh-tw' ? '台北' : '香港';

export default async function SavedWalksPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const enabled = reviewedPlans().filter(plan => enabledPilotPlan(plan.locale));
  const walks = enabled.map(plan => ({
    id: plan.id,
    title: plan.title,
    market: marketLabel(plan.locale),
    href: `/${publicLanguage(plan.locale) ?? plan.locale}/walks/${plan.id}`,
    stops: plan.stops.map(stop => ({ id: stop.id, name: stop.name })),
  }));
  const current = authoredLanguage(locale);
  const others = enabled.filter(plan => plan.locale !== current);
  return <main className="k-page">
    <nav aria-label="目的地"><Link className="k-text-btn" href={`/${locale}/destinations`}>← 目的地</Link></nav>
    <h1>我的路線</h1>
    {walks.length
      ? <SavedWalks walks={walks} />
      : <p>此市場暫未提供可儲存的路線。</p>}
    {others.length > 0 && <section><h2>探索其他路線</h2>
      <ul>{others.map(plan => <li key={plan.id}>
        <Link className="public-content-link" href={walks.find(walk => walk.id === plan.id)?.href ?? '#'}>
          {marketLabel(plan.locale)} · {plan.title}
        </Link>
      </li>)}</ul>
    </section>}
  </main>;
}
