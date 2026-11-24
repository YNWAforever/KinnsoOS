import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { capabilities } from '../../../../lib/contracts/capabilities';
import { DestinationWalk, previewWalk, resolvedWalk } from '../../../../lib/walks/DestinationWalk';
import { WalkTripAdoption } from '../../../../lib/walks/WalkTripAdoption';
import { WalkShare } from '../../../travel/WalkShare';
import { WalkCompletion } from '../../../travel/WalkCompletion';
import { WalkPrintActions } from '../../../travel/WalkPrintActions';
import { WalkOffline } from '../../../travel/WalkOffline';
import { WalkInstall } from '../../../travel/WalkInstall';
import { WalkUpdateNotice } from '../../../travel/WalkUpdateNotice';
import { WalkTripCopy } from '../../../travel/WalkTripCopy';
import { TelemetryConsent } from '../../../travel/TelemetryConsent';

type Props = { params: Promise<{ locale: string; walk: string }> };

async function routePlan({ params }: Props) {
  const { locale, walk } = await params;
  const plan = previewWalk(locale);
  if (!plan || plan.id !== walk) notFound();
  const result = await resolvedWalk(plan);
  if (result.state === 'missing') notFound();
  return { locale, plan, result };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { plan, result } = await routePlan(props);
  return { title: result.state === 'ready' ? result.walk.title : plan.title, robots: { index: false, follow: false } };
}

export default async function WalkPage(props: Props) {
  const { locale, plan, result } = await routePlan(props);
  const measuring = capabilities(process.env).telemetry.mode === 'connected' && process.env.KINNSO_SYNTHETIC_RUN !== 'true';
  return <main className="k-page">
    <nav aria-label="目的地"><Link className="k-text-btn" href={`/${locale}/destinations`}>← 目的地</Link> <Link className="k-text-btn" href={`/${locale}/walks`}>我的路線</Link></nav>
    <h1>{plan.locale === 'zh-hk' ? '西九文化區' : '台北信義區'}</h1>
    <TelemetryConsent enabled={measuring} fieldEnabled={measuring && process.env.KINNSO_ENVIRONMENT !== 'local'} />
    {result.state === 'ready' && result.source === 'reviewed' && <p>已審核示範路線 · 未連結營運核對的創作者版本</p>}
    {result.state === 'ready' && result.source === 'approved' && <p>營運已核對創作者版本</p>}
    {result.state === 'ready' && result.source === 'approved' && result.walk.credit && <WalkUpdateNotice walkId={result.walk.id} version={result.walk.credit.version} />}
    {result.state === 'ready' && <WalkShare href={`/${locale}/walks/${plan.id}`} title={result.walk.title} />}
    {result.state === 'ready' && <WalkOffline walkId={plan.id} href={`/${locale}/walks/${plan.id}`} />}
    {result.state === 'ready' && <WalkInstall walkId={plan.id} />}
    {result.state === 'ready' ? <><DestinationWalk plan={result.walk} stopNotes />{result.source === 'approved' && <WalkTripAdoption walk={result.walk} flowId={crypto.randomUUID()} />}<WalkCompletion walk={result.walk} hubHref={`/${locale}/walks`} /><WalkPrintActions walk={result.walk} /><WalkTripCopy walk={result.walk} tripsHref={`/${locale === 'en' ? 'en' : 'zh-HK'}/trips`} /></> : <p role="alert">暫時未能載入路線。<a className="public-content-link" href={`/${locale}/walks/${plan.id}`}>重新載入</a></p>}
    {result.state === 'ready' && <Link className="k-btn" href={`/${locale}/walks/${plan.id}/shop-preview`}>預覽分店消息</Link>}
    {capabilities(process.env).creator.mode === 'connected' && <Link className="k-btn" href="/zh-HK/studio/guides/new">創作自己的步行路線</Link>}
  </main>;
}
