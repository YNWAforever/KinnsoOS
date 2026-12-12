import Link from 'next/link';
import {notFound} from 'next/navigation';
import {PicksWordmark} from '../../../travel/PicksHero';
import {uuid} from '../../../../lib/api/validation';
import {currentActor} from '../../../../lib/auth/actor';
import {capabilities} from '../../../../lib/contracts/capabilities';
import {serverClient} from '../../../../lib/supabase/server';
import {OwnerAccessMessage, SmeOwnerHandoff, type OwnerCompany} from './SmeOwnerHandoff';
import styles from './handoff.module.css';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{locale: string}>;
  searchParams: Promise<{company?: string | string[]}>;
};

export async function generateMetadata({params}: Props) {
  const {locale} = await params;
  return {
    title: locale === 'zh-HK' ? 'SMEassistant 私人交接' : 'SMEassistant handoff',
    robots: {index: false, follow: false},
  };
}

async function ownerCompanies(membershipIds: string[]): Promise<OwnerCompany[] | null> {
  try {
    const client = await serverClient();
    const result = await client?.rpc('get_kinnso_merchant_memberships');
    if (!result || result.error || !Array.isArray(result.data)) return null;
    return result.data.filter(row =>
      row?.role === 'owner' && uuid(row.merchantId) && typeof row.name === 'string' &&
      membershipIds.includes(row.merchantId)
    ).map(row => ({id: row.merchantId, name: row.name}));
  } catch {
    return null;
  }
}

export default async function Page({params, searchParams}: Props) {
  const {locale} = await params;
  if (locale !== 'en' && locale !== 'zh-HK') notFound();
  const t = (en: string, zh: string) => locale === 'en' ? en : zh;
  const {company} = await searchParams;
  const requested = uuid(company) ? company.toLowerCase() : null;
  const actor = await currentActor();
  const path = `/${locale}/merchant/smeassistant`;
  const returnPath = requested ? path + '?company=' + requested : path;
  let content;
  let selected: OwnerCompany | undefined;

  if (!actor) {
    content = <OwnerAccessMessage locale={locale} reason="sign-in" returnPath={returnPath}/>;
  } else if (capabilities(process.env).merchant.mode !== 'connected') {
    content = <OwnerAccessMessage locale={locale} reason="unavailable" returnPath={returnPath}/>;
  } else if (actor.roles.includes('merchant') && actor.merchantMemberships.length) {
    const companies = await ownerCompanies(actor.merchantMemberships);
    selected = company === undefined ? companies?.[0] : companies?.find(item => item.id === requested);
    content = companies && selected
      ? <SmeOwnerHandoff key={actor.id + ':' + selected.id} locale={locale} actorId={actor.id} merchantId={selected.id} companies={companies}/>
      : <OwnerAccessMessage locale={locale} reason={companies ? 'owner-only' : 'unavailable'} returnPath={returnPath}/>;
  } else {
    content = <OwnerAccessMessage locale={locale} reason="owner-only" returnPath={returnPath}/>;
  }

  return <div className={styles.page} lang={locale}>
    <header className={styles.topbar}>
      <div className={styles.wrap}>
        <Link href={`/${locale}`} className={styles.brand}><PicksWordmark/></Link>
        <Link href={`/${locale}/me`}>{t('Account settings', '帳戶設定')}</Link>
      </div>
    </header>
    <main className={styles.wrap}>
      <div className={styles.intro}>
        <Link href={`/${locale}/merchant`} prefetch={false}>
          {t('Back to merchant workspace', '返回商戶工作區')}
        </Link>
        <h1>{t('SMEassistant handoff', 'SMEassistant 私人交接')}</h1>
      </div>
      {content}
    </main>
  </div>;
}
