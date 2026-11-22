import Link from 'next/link';
import { cache, type ReactNode } from 'react';
import { authoredLanguage, publicLanguage } from '../seo/public-language';
import { enabledPilotPlan, type PilotPlan, type Walk } from './plans';
import { readPilotWalk } from './published-walk';
import { withShopNotes } from './shop-notes';
import { PilotWalkCard } from './PilotWalkCard';

export function previewWalk(locale: string) {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.KINNSO_SYNTHETIC_RUN !== 'true') return null;
  return enabledPilotPlan(authoredLanguage(locale) ?? '');
}

export const resolvedWalk = cache(async (plan: PilotPlan) => {
  const result = await readPilotWalk(plan, process.env);
  if (result.state !== 'ready') return result;
  return { state: 'ready' as const, walk: await withShopNotes(result.walk, process.env), source: result.source };
});

export function DestinationWalk({ plan, savedOnly = false, renderNote }: {
  plan: Walk; savedOnly?: boolean;
  renderNote?: (stop: Walk['stops'][number], index: number) => ReactNode;
}) {
  const locale = publicLanguage(plan.locale);
  return <div className="os-destination-walk">
    <PilotWalkCard plan={plan} savedOnly={savedOnly} renderNote={renderNote} guideHref={plan.credit && `/${locale}/g/${plan.credit.guideId}`}
      returnTo={{ href: `/${locale}/destinations#article-pilot-plan`, label: '在目的地查看已儲存路線' }} />
  </div>;
}

export function DestinationWalkEntry({ plan }: { plan: Walk }) {
  return <section>
    <Link className="k-btn" href={`/${publicLanguage(plan.locale)}/walks/${plan.id}`}>{plan.title}</Link>
    <DestinationWalk plan={plan} savedOnly />
  </section>;
}
