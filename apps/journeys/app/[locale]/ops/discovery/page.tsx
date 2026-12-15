import {notFound} from 'next/navigation';
import {PicksWordmark} from '../../../travel/PicksHero';
import {currentActor} from '../../../../lib/auth/actor';
import {capabilities} from '../../../../lib/contracts/capabilities';
import {journeyMeasurementEnabled} from '../../../../lib/journey-flow/consent';
import {DiscoveryDashboard} from './DiscoveryDashboard';
import styles from './discovery.module.css';

export const dynamic = 'force-dynamic';
type Props = {params: Promise<{locale: string}>};
const title = (locale: string) => locale === 'en' ? 'Discovery performance' : '探索成效';

export async function generateMetadata({params}: Props) {
  return {title: title((await params).locale), robots: {index: false, follow: false}};
}

export default async function Page({params}: Props) {
  const {locale} = await params;
  if (locale !== 'en' && locale !== 'zh-HK') notFound();
  const t = (en: string, zh: string) => locale === 'en' ? en : zh;
  const path = '/' + locale + '/ops/discovery';
  const actor = await currentActor().catch(() => undefined);
  let content;
  if (actor === null) {
    content = <section className={styles.card}>
      <p>{t('Sign in with your operations account to see this report.', '請以營運團隊帳戶登入以查看報告。')}</p>
      <a className={styles.primary} href={'/' + locale + '/sign-in?next=' + encodeURIComponent(path)}>
        {t('Sign in', '登入')}
      </a>
    </section>;
  } else if (!actor || capabilities(process.env).ops.mode !== 'connected') {
    content = <p role="alert">{t('Unable to check access. Please try again later.', '暫時無法確認權限，請稍後再試。')}</p>;
  } else if (!Array.isArray(actor.roles) || !actor.roles.includes('ops')) {
    content = <p role="alert">{t('Only active operations members can view this report.', '只有現任營運團隊成員可查看此報告。')}</p>;
  } else {
    content = <DiscoveryDashboard key={actor.id} actorId={actor.id} locale={locale}
      discoveryEnabled={process.env.KINNSO_DISCOVERY_METRICS_ENABLED === 'true'}
      journeyEnabled={journeyMeasurementEnabled(process.env)}/>;
  }

  return <div lang={locale} className={styles.page}>
    <header className={styles.header}>
      <div className={styles.wrap}>
        <a className={styles.brand} href={'/' + locale}><PicksWordmark/></a>
        <nav>
          <a href={t('/zh-HK/ops/discovery', '/en/ops/discovery')} lang={t('zh-HK', 'en')}>{t('繁中', 'English')}</a>
          <a href={'/' + locale + '/me'}>{t('Account', '帳戶')}</a>
        </nav>
      </div>
    </header>
    <main className={styles.wrap}>
      <div className={styles.intro}>
        <a href={'/' + locale + '/ops/monitoring'}>← {t('Operations measurements', '營運量測')}</a>
        <h1>{title(locale)}</h1>
      </div>
      {content}
    </main>
  </div>;
}
