import {notFound} from 'next/navigation';
import {currentActor} from '../../../lib/auth/actor';
import {actorDisplayName} from '../../../lib/account/identity';
import {callbackOrigin} from '../../../lib/auth/callback-origin';
import {CONSOLIDATED_ORIGIN} from '../../../lib/seo/migration-policy';
import {ConnectAI} from './ConnectAI';

type Props = {params: Promise<{locale: string}>};
export const dynamic = 'force-dynamic';

export async function generateMetadata({params}: Props) {
  const {locale} = await params;
  return {title: locale === 'en' ? 'Connect your AI' : '連接你的 AI 助手', robots: {index: false, follow: false}};
}

export default async function Page({params}: Props) {
  const {locale} = await params;
  if (locale !== 'en' && locale !== 'zh-HK') notFound();
  const actor = await currentActor();
  const owner = actor?.id ? {id: actor.id, name: actorDisplayName(actor), creator: actor.roles.includes('creator')} : null;
  const configured = callbackOrigin(process.env);
  const local = configured && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(configured).hostname);
  const origin = local && configured ? configured : CONSOLIDATED_ORIGIN;
  return <ConnectAI key={owner?.id ?? 'guest'} locale={locale} owner={owner} origin={origin}/>;
}
