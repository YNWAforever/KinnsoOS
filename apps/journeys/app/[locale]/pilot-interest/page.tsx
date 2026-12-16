import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { currentActor } from '../../../lib/auth/actor';
import { activePilotInterestNotice } from '../../../lib/pilot-interest/repository';
import { PilotInterestPanel } from './PilotInterestPanel';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function PilotInterestPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (locale !== 'en' && locale !== 'zh-HK') notFound();
  const notice = activePilotInterestNotice();
  if (!notice) notFound();
  const actor = await currentActor();
  return <main className="k-auth-page">
    <PilotInterestPanel key={actor?.id ?? 'guest'} locale={locale} actorId={actor?.id ?? null} notice={notice} enabled />
  </main>;
}
