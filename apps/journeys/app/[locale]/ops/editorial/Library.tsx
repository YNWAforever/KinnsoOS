import {useEffect, useState} from 'react';
import type {Key} from '../../../../lib/newsroom/contracts';
import {categories, keyQuery, type T} from './model';
import {message, type Desk, type Listing, type Scope} from './client';
import {Icon, Language, Status} from './Controls';
import s from './editorial.module.css';

const pageSize = 24;
export function Library({api, t, selected, startLocale, refresh, busy, open, create, visible, hide}: {
  api: Desk; t: T; selected: Key; startLocale: Key['locale']; refresh: number; busy: boolean;
  open: (key: Key) => void; create: (locale: Key['locale']) => void; visible: boolean; hide: () => void;
}) {
  const [locale, setLocale] = useState(startLocale);
  const [scope, setScope] = useState<Scope>('workspace');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setListing(null);
    api.list(locale, scope, q, offset, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      if (!data.items.length && offset > 0) setOffset(0);
      else setListing(data);
    }).catch(e => { if (!controller.signal.aborted) setError(message(e, t)); });
    return () => controller.abort();
  }, [api, locale, scope, q, offset, refresh, retry, t]);

  return <aside id="library" aria-label={t('Article library', '文章庫')} className={s.library} data-visible={visible}>
    <div className={s.filters}>
      <div className={s.between}>
        <h2><Icon name="library"/>{t('Articles', '文章')}</h2>
        <button className={s.orange} disabled={busy} onClick={() => create(locale)}><Icon name="plus"/>{t('New article', '新增文章')}</button>
        <button className={s.mobile} onClick={hide} aria-label={t('Back to editor', '返回編輯器')}><Icon name="close"/></button>
      </div>
      <div className={s.segment}>
        {(['workspace', 'library'] as const).map(v =>
          <button key={v} aria-pressed={scope === v} onClick={() => {setScope(v); setOffset(0);}}>
            {v === 'workspace' ? t('Workspace', '工作區') : t('Source library', '原文庫')}
          </button>)}
      </div>
      <Language label={t('Library language', '文章庫語言')} value={locale} t={t}
        change={v => {setLocale(v); setOffset(0);}}/>
      <form role="search" className={s.row} onSubmit={e => {
        e.preventDefault(); setQ(search.trim()); setOffset(0); setRetry(n => n + 1);
      }}>
        <input type="search" aria-label={t('Search articles', '搜尋文章')} autoComplete="off"
          placeholder={t('Search title or ID', '搜尋標題或識別碼')} maxLength={240} value={search}
          onChange={e => {setSearch(e.target.value); if (!e.target.value) {setQ(''); setOffset(0);}}}/>
        <button aria-label={t('Search', '搜尋')}><Icon name="search"/></button>
      </form>
    </div>
    <div key={locale + scope + q + offset} className={s.results}>
      {error ? <div className={s.empty} role="alert">{error}<button onClick={() => setRetry(n => n + 1)}>{t('Retry', '重試')}</button></div>
        : !listing ? <p className={s.empty} role="status">{t('Loading articles…', '正在載入文章…')}</p>
        : !listing.items.length ? <div className={s.empty} role="status">
          {scope === 'workspace' && !q ? <>
            {t('No editions yet in this language.', '此語言尚未有編輯版本。')}
            <button onClick={() => setScope('library')}>{t('Browse originals', '瀏覽原文')} →</button>
          </> : t('No matching articles.', '找不到相符文章。')}
        </div> : listing.items.map(item => <button key={keyQuery(item)} className={s.item}
          aria-current={keyQuery(item) === keyQuery(selected)} disabled={busy} onClick={() => open(item)}>
          <span className={s.between}><span>{categories(t)[item.category]}</span><Status t={t} {...item}/></span>
          <strong lang={item.locale}>{item.title || t('Untitled', '未命名')}</strong>
          <small>{item.slug}</small>
        </button>)}
    </div>
    {listing && listing.total > 0 && <div className={s.pager}>
      <button aria-label={t('Previous page', '上一頁')} disabled={!offset} onClick={() => setOffset(offset - pageSize)}><Icon name="left"/></button>
      <span role="status">{offset + 1}–{offset + listing.items.length} / {listing.total}</span>
      <button aria-label={t('Next page', '下一頁')} disabled={offset + pageSize >= listing.total}
        onClick={() => setOffset(offset + pageSize)}><Icon name="right"/></button>
    </div>}
  </aside>;
}
