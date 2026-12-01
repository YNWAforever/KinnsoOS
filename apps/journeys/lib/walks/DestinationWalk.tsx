import Link from 'next/link';
import { cache } from 'react';
import { capabilities } from '../contracts/capabilities';
import { publicLanguage } from '../seo/public-language';
import type { Walk, WalkTarget } from './plans';
import { readPilotWalk } from './published-walk';
import { withShopNotes } from './shop-notes';
import { PilotWalkCard } from './PilotWalkCard';
import { previewWalk } from './preview';

export {previewWalk};

export const resolvedWalk = cache(async (target: WalkTarget) => {
  const result = await readPilotWalk(target, process.env);
  if (result.state !== 'ready') return result;
  return { state: 'ready' as const, walk: await withShopNotes(result.walk, process.env), source: result.source };
});

export function DestinationWalk({ plan, walkHref, savedOnly = false, stopNotes = false }: {
  plan: Walk; walkHref?: string; savedOnly?: boolean; stopNotes?: boolean;
}) {
  const locale = publicLanguage(plan.locale);
  return <div className="os-destination-walk">
    <PilotWalkCard plan={plan} walkHref={walkHref} savedOnly={savedOnly} stopNotes={stopNotes} reportProblems={stopNotes && capabilities(process.env).notifications.mode === 'connected' && capabilities(process.env).pilot.mode === 'connected'} guideHref={plan.credit && `/${locale}/g/${plan.credit.guideId}`}
      returnTo={{ href: `/${locale}/destinations#article-pilot-plan`, label: '在目的地查看已儲存路線' }} />
  </div>;
}

export function DestinationWalkEntry({ plan }: { plan: Walk }) {
  return <section>
    <Link className="k-btn" href={`/${publicLanguage(plan.locale)}/walks/${plan.id}`}>{plan.title}</Link>
    <DestinationWalk plan={plan} savedOnly />
  </section>;
}
