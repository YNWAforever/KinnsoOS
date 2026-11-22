import Link from 'next/link';
import { cache } from 'react';
import { authoredLanguage, publicLanguage } from '../seo/public-language';
import { enabledPilotPlan, type PilotPlan, type Walk } from './plans';
import { readPilotWalk } from './published-walk';
import { PilotWalkCard } from './PilotWalkCard';

export function previewWalk(locale: string) {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.KINNSO_SYNTHETIC_RUN !== 'true') return null;
  return enabledPilotPlan(authoredLanguage(locale) ?? '');
}

export const resolvedWalk = cache((plan: PilotPlan) => readPilotWalk(plan, process.env));

export function DestinationWalk({ plan, savedOnly = false }: { plan: Walk; savedOnly?: boolean }) {
  const locale = publicLanguage(plan.locale);
  return <div className="os-destination-walk">
    <PilotWalkCard plan={plan} savedOnly={savedOnly} guideHref={plan.credit && `/${locale}/g/${plan.credit.guideId}`}
      returnTo={{ href: `/${locale}/destinations#article-pilot-plan`, label: '在目的地查看已儲存路線' }} />
  </div>;
}

export function DestinationWalkEntry({ plan }: { plan: Walk }) {
  return <section>
    <Link className="k-btn" href={`/${publicLanguage(plan.locale)}/walks/${plan.id}`}>{plan.title}</Link>
    <DestinationWalk plan={plan} savedOnly />
  </section>;
}
