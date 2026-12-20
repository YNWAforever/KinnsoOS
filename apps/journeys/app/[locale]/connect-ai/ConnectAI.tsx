'use client';

import Link from 'next/link';
import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {PicksWordmark} from '../../travel/PicksHero';
import {Icon} from '../../travel/ui';
import {subscribeAccountInvalidation} from '../../../lib/trips/local-drafts';
import {Copy, Review, message, type ReviewProps} from './Review';
import {Delivery} from './Delivery';
import {exampleDraft, importLimit, parseImport, proposalPreview, translate, type Locale, type Owner, type ProposalPreview} from './preview';
import styles from './connect.module.css';

type Props = {locale: Locale; origin: string; owner: Owner | null};

const subscribeToHydration = () => () => {};

export function ConnectAI({locale, origin, owner}: Props) {
  const t = translate(locale);
  const hydrated = useSyncExternalStore(subscribeToHydration, () => true, () => false);
  const [expired, setExpired] = useState(false);
  const [session, setSession] = useState<'ready' | 'checking' | 'checkingInbox' | 'retry'>('ready');
  const revision = useRef(0);
  const active = useRef(false);
  const invalidate = useCallback(() => {
    active.current = false;
    revision.current++;
  }, []);
  const expire = useCallback(() => {
    invalidate();
    setExpired(true);
    setSession('ready');
  }, [invalidate]);
  const verify = useCallback(async (creator: boolean) => {
    if (!owner || !active.current || document.hidden) return false;
    const version = revision.current;
    const response = await fetch('/' + locale + '/connect-ai/session', {
      cache:'no-store', redirect:'error', mode:'same-origin', headers:{'X-Kinnso-Intent-Actor':owner.id},
    }).catch(() => null);
    const result = response?.ok ? await response.json().catch(() => null) : null;
    if (version !== revision.current || !active.current || document.hidden) return false;
    if (response?.status === 401 || (result?.ok && typeof result.data?.id === 'string' && result.data.id !== owner.id)) {
      expire();
      return false;
    }
    if (!result?.ok || result.data?.id !== owner.id || !Array.isArray(result.data.roles)) {
      revision.current++;
      setSession('retry');
      return false;
    }
    if (creator && !result.data.roles?.includes('creator')) throw Error('creator');
    return true;
  }, [locale, owner, expire]);

  const checkSession = useCallback(async (pending: 'checking' | 'checkingInbox') => {
    const version = ++revision.current;
    setSession(pending);
    if (document.hidden) return;
    if (await verify(false) && version === revision.current) setSession('ready');
  }, [verify]);
  const revalidate = useCallback(() => checkSession('checking'), [checkSession]);
  // Keep the inbox mounted while checking a 401; only a failed verification refreshes after retry.
  const checkInbox = useCallback(async () => {
    const version = ++revision.current;
    setSession('checkingInbox');
    if (document.hidden) return false;
    if (await verify(false) && version === revision.current) {
      setSession('ready');
      return true;
    }
    return false;
  }, [verify]);

  useEffect(() => {
    if (!owner || expired) return;
    active.current = true;
    const unsubscribe = subscribeAccountInvalidation(next => { if (next !== owner.id) expire(); });
    document.addEventListener('visibilitychange', revalidate);
    window.addEventListener('pageshow', revalidate);
    return () => {
      invalidate();
      unsubscribe();
      document.removeEventListener('visibilitychange', revalidate);
      window.removeEventListener('pageshow', revalidate);
    };
  }, [owner, expired, revalidate, expire, invalidate]);

  const account = expired ? null : owner;
  const signIn = '/' + locale + '/sign-in?next=' + encodeURIComponent('/' + locale + '/connect-ai');
  const other = locale === 'en' ? 'zh-HK' : 'en';
  const review = {locale, owner:account, verify, locked:session !== 'ready'};
  return <div className={styles.page} lang={locale}>
    <header className={styles.bar}>
      <div className={styles.wrap}>
        <Link className={styles.brand + ' k-logo'} href={'/' + locale}><PicksWordmark/></Link>
        <nav aria-label={t('Navigation','導覽')}>
          <Link href={'/' + locale}>{t('Back to Picks','返回 Picks')}</Link>
          <Link href={'/' + other + '/connect-ai'} lang={other} hrefLang={other}><Icon name="globe" size={17}/>{t('繁體中文','English')}</Link>
          <Link className={styles.secondary} href={account ? '/' + locale + '/me' : signIn}>
            <Icon name="user" size={17}/>{account ? t('Account','我的帳戶') : t('Sign in','登入')}
          </Link>
        </nav>
      </div>
    </header>
    <main className={styles.wrap}>
      <div className={styles.intro}>
        <h1>{t('Connect your AI','連接你的 AI 助手')}</h1>
        <p>{t('Let your assistant find Kinnso picks. Bring a trip or guide back as a private draft and review it before deciding what to do next.',
          '讓 AI 助手搜尋 Kinnso 精選，再把行程或攻略帶回為私人草稿，先逐項審閱，再決定下一步。')}</p>
      </div>
      {expired && <p role="alert">{t('Your session ended or your account changed. Sign in again to continue.',
        '登入已逾時或帳戶已更改。請重新登入以繼續。')}</p>}
      {(session === 'checking' || session === 'checkingInbox') && <p role="status">{t('Checking your account…','正在核對帳戶…')}</p>}
      {session === 'retry' && <div className={styles.row}>
        <p role="alert">{t('Could not verify your account. You can still preview a local draft.','未能核對帳戶。你仍可在此分頁預覽草稿。')}</p>
        <button className={styles.secondary} data-testid="agent-retry-session" onClick={revalidate}>
          {t('Retry verification','重新核對帳戶')}
        </button>
      </div>}
      <fieldset key={account?.id ?? 'guest'} className={styles.controls} disabled={!hydrated} aria-busy={!hydrated}>
        <div className={styles.columns}>
          <Setup origin={origin} locale={locale}/>
          <ImportDraft {...review}/>
        </div>
        {account ? <Delivery {...review} owner={account} origin={origin} checkInbox={checkInbox}/> :
          <section className={styles.banner}>
            <div><h2><Icon name="lock"/>{t('Private draft inbox','私人草稿收件箱')}</h2>
              <p>{t('Sign in to review deliveries or give a compatible assistant a personal, write-only key for one draft type. It expires in 24 hours.',
                '登入後可審閱收到的草稿，或為相容的助手建立個人金鑰。金鑰只可投遞一類草稿，24 小時後失效。')}</p></div>
            <Link className={styles.primary} href={signIn}>{t('Sign in','登入')}<Icon name="arrow" size={17}/></Link>
          </section>}
      </fieldset>
    </main>
  </div>;
}

function Setup({locale, origin}: Omit<Props, 'owner'>) {
  const t = translate(locale);
  const url = origin + '/mcp';
  const config = JSON.stringify({mcpServers:{kinnso:{type:'http',url}}},null,2);
  return <section className={styles.panel}>
    <h2><Icon name="compass"/>{t('Search with your AI','用 AI 搜尋')}</h2>
    <p>{t('Add this public MCP server to a compatible assistant to find guides, articles and places. Read only. No key needed.',
      '在支援 MCP 的助手加入以下公開伺服器，即可搜尋攻略、文章和地點。只供查閱，毋須金鑰。')}</p>
    <div className={styles.endpoint}><code>{url}</code><Copy locale={locale} value={url} label={t('Copy URL','複製網址')}/></div>
    <details>
      <summary>{t('Setup and configuration','設定步驟及範例')}</summary>
      <p>{t('In MCP settings, add a remote server using Streamable HTTP. Paste the URL, or copy this example if your client accepts JSON. Keep personal details out of searches.',
        '在 MCP 設定新增遠端伺服器，選用 Streamable HTTP，然後貼上網址。如支援 JSON，可複製以下範例。搜尋時請勿輸入個人資料。')}</p>
      <pre>{config}</pre>
      <Copy locale={locale} value={config} label={t('Copy configuration','複製設定')}/>
    </details>
    <h3>{t('Download a skill','下載技能檔')}</h3>
    <p>{t('Use these instructions with your assistant to prepare a JSON draft.','讓助手按照檔案內的指引製作 JSON 草稿。')}</p>
    <div className={styles.row}>
      {(['trip','guide'] as const).map(kind => <a key={kind} className={styles.secondary}
        href={'/skills/kinnso-' + kind + '/SKILL.md'} download={'kinnso-' + kind + '.md'}>
        <Icon name="download" size={17}/>{kind === 'trip' ? t('Trip skill','行程技能') : t('Guide skill','攻略技能')}
      </a>)}
    </div>
  </section>;
}

function ImportDraft(review: ReviewProps) {
  const {locale,owner,verify} = review;
  const t = translate(locale);
  const [json, setJson] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<(ProposalPreview & {version:number}) | null>(null);
  const revision = useRef(0);
  function change(value: string) {
    ++revision.current;
    setError('');
    setPreview(null);
    setJson(value.length > importLimit ? '' : value);
    if (value.length > importLimit) setError(message(Error('too_large'), locale));
  }
  async function load(input: string | File) {
    change(typeof input === 'string' ? input : '');
    const version = revision.current;
    try {
      if (typeof input !== 'string' && input.size > importLimit) throw Error('too_large');
      const raw = typeof input === 'string' ? input : await input.text();
      if (version !== revision.current) return;
      const draft = parseImport(raw);
      if (draft.kind === 'guide') {
        if (!owner?.creator) throw Error('creator');
        setJson(raw);
        if (review.locked) throw Error('session');
        if (!await verify(true)) return;
      }
      if (version !== revision.current) return;
      setJson(raw);
      setPreview({...proposalPreview(draft, locale), version});
    } catch (error) {
      if (version === revision.current) setError(message(error, locale));
    }
  }
  return <section className={styles.panel}>
    <h2><Icon name="note"/>{t('Bring a draft','匯入草稿')}</h2>
    <p>{t('Open a JSON file or paste its contents. The preview stays in this tab.',
      '開啟 JSON 檔案或貼上內容。預覽只保留在此分頁。')}</p>
    <div className={styles.row}>
      <label className={styles.file}>
        <input type="file" data-testid="agent-file" accept=".json,application/json" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void load(file);
        }}/>
        <Icon name="plus" size={17}/>{t('Open JSON','開啟 JSON')}
      </label>
      <button className={styles.link} data-testid="agent-example"
        onClick={() => void load(JSON.stringify(exampleDraft(locale), null, 2))}>{t('Try an example','試用範例')}</button>
    </div>
    <label>{t('Draft JSON · up to 64 KB','草稿 JSON · 上限 64 KB')}
      <textarea data-testid="agent-json" rows={5} value={json} spellCheck={false} autoComplete="off"
        placeholder={t('Paste your draft here','在此貼上草稿')} onChange={e => change(e.target.value)}/>
    </label>
    <div className={styles.row}>
      <button data-testid="agent-import" className={styles.primary} disabled={!json.trim()}
        onClick={() => void load(json)}>{t('Preview draft','預覽草稿')}</button>
      {json && <button data-testid="agent-clear" className={styles.link} onClick={() => change('')}>{t('Clear draft','清除草稿')}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {preview && <Review {...review} key={preview.version} preview={preview}/>}
  </section>;
}
