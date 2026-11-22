import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DestinationWalk, previewWalk } from '../../../../lib/walks/DestinationWalk';

type Props = { params: Promise<{ locale: string; walk: string }> };

async function routePlan({ params }: Props) {
  const { locale, walk } = await params;
  const plan = previewWalk(locale);
  if (!plan || plan.id !== walk) notFound();
  return { locale, plan };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { plan } = await routePlan(props);
  return { title: plan.title, robots: { index: false, follow: false } };
}

export default async function WalkPage(props: Props) {
  const { locale, plan } = await routePlan(props);
  return <main className="k-page">
    <nav aria-label="目的地"><Link className="k-text-btn" href={`/${locale}/destinations`}>← 目的地</Link></nav>
    <h1>{plan.locale === 'zh-hk' ? '西九文化區' : '台北信義區'}</h1>
    <DestinationWalk plan={plan} />
  </main>;
}
