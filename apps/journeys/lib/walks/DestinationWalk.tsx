import Link from 'next/link';
import { authoredLanguage, publicLanguage } from '../seo/public-language';
import { enabledPilotPlan } from './plans';
import { PilotWalkCard } from './PilotWalkCard';

export function previewWalk(locale: string) {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.KINNSO_SYNTHETIC_RUN !== 'true') return null;
  return enabledPilotPlan(authoredLanguage(locale) ?? '');
}

type Plan = NonNullable<ReturnType<typeof previewWalk>>;

export function DestinationWalk({ plan, savedOnly = false }: { plan: Plan; savedOnly?: boolean }) {
  const locale = publicLanguage(plan.locale);
  return <div className="os-destination-walk">
    <PilotWalkCard plan={plan} savedOnly={savedOnly} returnTo={{ href: `/${locale}/destinations#article-pilot-plan`, label: '在目的地查看已儲存路線' }} />
  </div>;
}

export function DestinationWalkEntry({ locale }: { locale: string }) {
  const plan = previewWalk(locale);
  if (!plan) return null;
  return <section>
    <Link className="k-btn" href={`/${publicLanguage(locale)}/walks/${plan.id}`}>{plan.title}</Link>
    <DestinationWalk plan={plan} savedOnly />
  </section>;
}
