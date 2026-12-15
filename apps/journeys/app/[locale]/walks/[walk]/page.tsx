import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { capabilities } from '../../../../lib/contracts/capabilities';
import { journeyMeasurementEnabled } from '../../../../lib/journey-flow/consent';
import { DestinationWalk, previewWalk, resolvedWalk } from '../../../../lib/walks/DestinationWalk';
import { authoredLanguage } from '../../../../lib/seo/public-language';
import { readPublicDestination, type PublicDestination } from '../../../../lib/seo/public-destinations';
import { readAuthoredWalkTarget, type WalkResult } from '../../../../lib/walks/published-walk';
import { reviewedPlan, type WalkTarget } from '../../../../lib/walks/plans';
import { WalkTripAdoption } from '../../../../lib/walks/WalkTripAdoption';
import { WalkShare } from '../../../travel/WalkShare';
import { WalkCompletion } from '../../../travel/WalkCompletion';
import { WalkPrintActions } from '../../../travel/WalkPrintActions';
import { WalkOffline } from '../../../travel/WalkOffline';
import { WalkInstall } from '../../../travel/WalkInstall';
import { WalkUpdateNotice } from '../../../travel/WalkUpdateNotice';
import { WalkTripCopy } from '../../../travel/WalkTripCopy';
import { WalkMeasurementConsent } from '../../../travel/WalkMeasurementConsent';

type Props = { params: Promise<{ locale: string; walk: string }> };
type Route = { locale: string; walkId: string; target: WalkTarget; destinationName: string; reviewed: boolean; result: WalkResult };

async function routePlan({ params }: Props): Promise<Route> {
  const { locale, walk } = await params;
  const plan = previewWalk(locale, walk);
  if (plan) {
    const result = await resolvedWalk(plan);
    if (result.state === 'missing') notFound();
    return { locale, walkId: plan.id, target: plan, destinationName: plan.destinationName, reviewed: true, result };
  }
  // A registry route that is not enabled here stays a 404; only an approval creates an authored walk.
  if (reviewedPlan(walk)) notFound();
  const language = authoredLanguage(locale);
  if (!language) notFound();
  const authored = await readAuthoredWalkTarget(walk, language, process.env);
  if (!authored) notFound();
  let destination: PublicDestination | null = null;
  try {
    destination = await readPublicDestination(authored.destinationSlug, process.env);
  } catch {
    return { locale, walkId: walk, target: authored.target, destinationName: '', reviewed: false,
      result: { state: 'unavailable' } as WalkResult };
  }
  if (!destination) notFound();
  const result = await resolvedWalk(authored.target);
  if (result.state === 'missing') notFound();
  return { locale, walkId: walk, target: authored.target, destinationName: destination.name, reviewed: false, result };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { walkId, destinationName, result } = await routePlan(props);
  return { title: result.state === 'ready' ? result.walk.title : destinationName || walkId, robots: { index: false, follow: false } };
}

export default async function WalkPage(props: Props) {
  const { locale, walkId, destinationName, reviewed, result } = await routePlan(props);
  const measuring = capabilities(process.env).telemetry.mode === 'connected' && process.env.KINNSO_SYNTHETIC_RUN !== 'true';
  const journeyEnabled = journeyMeasurementEnabled(process.env);
  return <main className="k-page" data-offline-walk={result.state === 'ready' ? walkId : undefined}>
    <nav aria-label="目的地"><Link className="k-text-btn" href={`/${locale}/destinations`}>← 目的地</Link> <Link className="k-text-btn" href={`/${locale}/walks`}>我的路線</Link></nav>
    <h1>{destinationName}</h1>
    <WalkMeasurementConsent enabled={measuring} journeyMeasurementEnabled={journeyEnabled} />
    {result.state === 'ready' && result.source === 'reviewed' && <p>已審核示範路線 · 未連結營運核對的創作者版本</p>}
    {result.state === 'ready' && result.source === 'approved' && <p>營運已核對創作者版本</p>}
    {result.state === 'ready' && result.source === 'approved' && result.walk.credit && <WalkUpdateNotice walkId={result.walk.id} version={result.walk.credit.version} />}
    {result.state === 'ready' && <WalkShare href={`/${locale}/walks/${walkId}`} title={result.walk.title} />}
    {result.state === 'ready' && <WalkOffline walkId={walkId} href={`/${locale}/walks/${walkId}`} />}
    {result.state === 'ready' && <WalkInstall walkId={walkId} />}
    {result.state === 'ready' ? <><DestinationWalk plan={result.walk} stopNotes />{result.source === 'approved' && <WalkTripAdoption walk={result.walk} flowId={crypto.randomUUID()} />}<WalkCompletion walk={result.walk} hubHref={`/${locale}/walks`} /><WalkPrintActions walk={result.walk} /><WalkTripCopy walk={result.walk} tripsHref={`/${locale === 'en' ? 'en' : 'zh-HK'}/trips`} /></> : <p role="alert">暫時未能載入路線。<a className="public-content-link" href={`/${locale}/walks/${walkId}`}>重新載入</a></p>}
    {result.state === 'ready' && reviewed && <Link className="k-btn" href={`/${locale}/walks/${walkId}/shop-preview`}>預覽分店消息</Link>}
    {capabilities(process.env).creator.mode === 'connected' && <Link className="k-btn" href="/zh-HK/studio/guides/new">創作自己的步行路線</Link>}
  </main>;
}
