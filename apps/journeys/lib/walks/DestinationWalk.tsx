import Link from 'next/link';
import { cache } from 'react';
import { authoredLanguage, publicLanguage } from '../seo/public-language';
import { enabledPilotPlans, type PilotPlan, type Walk } from './plans';
import { readPilotWalk } from './published-walk';
import { withShopNotes } from './shop-notes';
import { PilotWalkCard } from './PilotWalkCard';
import { walkRouteEnabled } from './preview';

export function previewWalk(locale: string, walkId: string) {
  if (!walkRouteEnabled(process.env)) return null;
  const language = authoredLanguage(locale);
  if (!language) return null;
  return enabledPilotPlans().find(plan => plan.locale === language && plan.id === walkId) ?? null;
}

export const resolvedWalk = cache(async (plan: PilotPlan) => {
  const result = await readPilotWalk(plan, process.env);
  if (result.state !== 'ready') return result;
  return { state: 'ready' as const, walk: await withShopNotes(result.walk, process.env), source: result.source };
});

export function DestinationWalk({ plan, savedOnly = false, stopNotes = false }: {
  plan: Walk; savedOnly?: boolean; stopNotes?: boolean;
}) {
  const locale = publicLanguage(plan.locale);
  return <div className="os-destination-walk">
    <PilotWalkCard plan={plan} savedOnly={savedOnly} stopNotes={stopNotes} guideHref={plan.credit && `/${locale}/g/${plan.credit.guideId}`}
      returnTo={{ href: `/${locale}/destinations#article-pilot-plan`, label: '在目的地查看已儲存路線' }} />
  </div>;
}

export function DestinationWalkEntry({ plan }: { plan: Walk }) {
  return <section>
    <Link className="k-btn" href={`/${publicLanguage(plan.locale)}/walks/${plan.id}`}>{plan.title}</Link>
    <DestinationWalk plan={plan} savedOnly />
  </section>;
}
