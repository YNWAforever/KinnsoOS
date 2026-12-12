import Link from 'next/link';
import {PicksWordmark} from '../../travel/PicksHero';
import { notFound } from 'next/navigation';
import { signIn } from './actions';
import { AccountLanguageHint } from '../../auth/AccountLanguageHint';
import { backendTarget } from '../../../lib/contracts/capabilities';
import {pageAuthIntent,authPath,type EntryQuery} from '../../../lib/auth/auth-intent';
import {authFailureMessage} from '../../../lib/auth/failure';
import {AuthSubmit,AuthError} from '../../auth/AuthSubmit';
export const metadata = { title: 'Sign in', robots: { index: false, follow: false } };
export default async function SignInPage({ params, searchParams }: {
  params: Promise<{ locale: string }>; searchParams: Promise<EntryQuery>;
}) {
  const { locale } = await params;
  if (!['en', 'zh-HK'].includes(locale)) notFound();
  const query = await searchParams;
  const {error,notice} = query;
  const target = backendTarget(process.env);
  const t = (en: string, zh: string) => locale === 'en' ? en : zh;
  const intent=pageAuthIntent(query,locale,'sign-in');
  const safeNext=intent.next;
  const task=safeNext.split(/[?#]/,1)[0].split('/')[2];
  const studioContext=task==='studio';
  const context=safeNext&&safeNext!==`/${locale}`
    ? task==='requests'
      ? t('Sign in to check your booking requests.','登入後查看你的預訂申請。')
      : task==='trips'
        ? t('Sign in to keep your trips in one place.','登入後在同一個地方整理行程。')
        : studioContext
          ? t('Sign in to open your creator studio.','登入後開啟創作者工作室。')
          : t('Sign in to continue.','登入後繼續。')
    : t('Use your Kinnso account to keep plans, requests and guides together.','使用 Kinnso 帳戶，把行程、預訂與攻略集中管理。');
  return <main className="k-auth-page">
    <section className="k-auth-card" aria-labelledby="sign-in-title">
      <Link className="k-logo k-auth-logo" href={`/${locale}`}><PicksWordmark/></Link>
      <div className="k-auth-copy">
        <p className="k-eyebrow">KINNSO</p>
        <h1 id="sign-in-title">{studioContext?t('Sign in to your creator studio','登入你的創作者工作室'):t('Sign in to Kinnso', '登入 Kinnso')}</h1>
        <p>{context}</p>
        <AccountLanguageHint locale={locale} fromLocale={query.fromLocale} next={safeNext}/>
      </div>
      {notice==='cleanup-failed'&&<p role="alert" className="k-alert error">{t('Signed out, but device copies could not be cleared. Clear this site’s data on a shared device.','已登出，但未能清除裝置副本。如使用共用裝置，請清除此網站資料。')}</p>}
      {!target ? <p role="alert">{t('Account service is unavailable.', '帳戶服務暫未接通。')}</p> :
        <form action={signIn} className="k-form">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="next" value={safeNext} />
          <label>{t('Email', '電郵')}<input name="email" type="email" autoComplete="email" maxLength={254} required aria-describedby={error?'auth-error':undefined}/></label>
          <label>{t('Password', '密碼')}<input name="password" type="password" autoComplete="current-password" maxLength={1024} required aria-describedby={error?'auth-error':undefined}/></label>
          {error && <AuthError message={authFailureMessage(error,locale,'sign-in')}/>}
          <AuthSubmit label={t('Sign in','登入')} busyLabel={t('Signing in…','正在登入…')}/>
        </form>}
      <div className="k-auth-links">
        <Link href={authPath(intent,'sign-up')}>{studioContext?t('Create a creator account','建立創作者帳戶'):t('Create an account','建立帳戶')}</Link>
        <Link href={authPath(intent,'forgot-password')}>{t('Forgot password?','忘記密碼？')}</Link>
      </div>
      <Link className="k-auth-back" href={safeNext}>{t('Cancel and return','取消及返回')}</Link>
    </section>
  </main>;
}
