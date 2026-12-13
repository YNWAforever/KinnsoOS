import {notFound} from 'next/navigation';
import {currentActor} from '../../../../lib/auth/actor';
import {capabilities} from '../../../../lib/contracts/capabilities';
import {PicksWordmark} from '../../../travel/PicksHero';
import {Newsroom} from './Newsroom';
import {deepLink, keyQuery, translator} from './model';
import s from './editorial.module.css';

export const dynamic = 'force-dynamic';
type Props = {
  params: Promise<{locale: string}>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({params}: Props) {
  return {
    title: (await params).locale === 'en' ? 'Editorial desk' : '文章編輯室',
    robots: {index: false, follow: false},
  };
}

export default async function Page({params, searchParams}: Props) {
  const {locale} = await params;
  if (locale !== 'en' && locale !== 'zh-HK') notFound();
  const t = translator(locale);
  const initial = deepLink(await searchParams);
  const suffix = '/ops/editorial' + (initial ? '?' + keyQuery(initial) : '');
  const other = locale === 'en' ? 'zh-HK' : 'en';
  const actor = await currentActor().catch(() => undefined);
  let content;
  if (actor === null) {
    content = <a href={'/' + locale + '/sign-in?next=' + encodeURIComponent('/' + locale + suffix)}>
      {t('Sign in with your operations account', '請以營運團隊帳戶登入')} →
    </a>;
  } else if (!actor || capabilities(process.env).ops.mode !== 'connected') {
    content = <p role="alert">{t('Unable to verify access. Try again later.', '暫時無法確認權限，請稍後再試。')}</p>;
  } else if (!Array.isArray(actor.roles) || !actor.roles.includes('ops')) {
    content = <p role="alert">{t('Only active operations members can edit articles.', '只有現任營運團隊成員可編輯文章。')}</p>;
  } else if (process.env.KINNSO_NEWSROOM_ENABLED !== 'true') {
    content = <p role="status">{t('The editorial desk is turned off.', '文章編輯室已停用。')}</p>;
  } else {
    content = <Newsroom key={actor.id} actorId={actor.id} locale={locale} initial={initial}
      aiEnabled={process.env.KINNSO_NEWSROOM_AI_ENABLED === 'true'}/>;
  }
  return <div className={s.page} lang={locale}>
    <header className={s.mast}>
      <a className={s.brand} href={'/' + locale}><PicksWordmark/></a>
      <h1>{t('Editorial desk', '文章編輯室')}</h1>
      <nav>
        <a href={'/' + locale + '/ops/monitoring'}>{t('Operations', '營運')}</a>
        <a href={'/' + other + suffix} lang={other}>{t('繁中', 'English')}</a>
      </nav>
    </header>
    <main className={s.main}>{content}</main>
  </div>;
}
