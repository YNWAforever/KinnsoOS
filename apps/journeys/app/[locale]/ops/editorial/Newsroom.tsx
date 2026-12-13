'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {Draft, Key, Photo} from '../../../../lib/newsroom/contracts';
import {subscribeAccountInvalidation} from '../../../../lib/trips/local-drafts';
import {useUnsavedDraftGuard} from '../../../travel/UnsavedDraftGuard';
import {article, blank, canReview, changedOriginal, edited, fieldNames, formatDate, identity, keyQuery,
  limits, tooLong, translator, validSlug, writePayload, type Action, type Article, type UiLocale} from './model';
import {createDesk, DeskError, message, type Desk} from './client';
import {Library} from './Library';
import {ArticleEditor} from './ArticleEditor';
import {Icon, Status} from './Controls';
import {Confirm, History, Preview, type Decision} from './Panels';
import {Photos} from './Photos';
import {Assist} from './Assist';
import s from './editorial.module.css';

type Props = {locale: UiLocale; actorId: string; aiEnabled: boolean; initial: Key | null};
type Panel = 'preview' | 'history' | 'photos' | 'assist' | Decision | null;

function address(key?: Key) {
  history.replaceState(history.state, '', location.pathname + (key ? '?' + keyQuery(key) : ''));
}

export function Newsroom({actorId, locale, aiEnabled, initial}: Props) {
  const t = useMemo(() => translator(locale), [locale]);
  const [doc, setDoc] = useState<Article>(() => blank(initial?.locale ?? locale));
  const [api, setApi] = useState<Desk>();
  const [locked, setLocked] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [showLibrary, setShowLibrary] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const [first] = useState(initial);
  const editor = useRef<HTMLDivElement>(null);
  const libraryTrigger = useRef<HTMLButtonElement>(null);
  function toggleLibrary(visible: boolean) {
    setShowLibrary(visible);
    requestAnimationFrame(() => {
      const target = visible ? document.querySelector<HTMLButtonElement>('#library button') : libraryTrigger.current;
      target?.focus();
    });
  }
  const pending = useRef(false);
  const {edition} = doc.detail;
  const dirty = edited(doc);
  const original = edition.imported && edition.revision === 0;
  const saved = edition.revision > 0 && !dirty;

  const resetView = useCallback((next: Article) => {
    setDoc(next);
    setShowLibrary(false);
    setError('');
    setConflict(false);
    setNotice('');
    address(next.fresh ? undefined : next.detail.edition);
    requestAnimationFrame(() => {
      editor.current?.scrollTo(0, 0);
      editor.current?.querySelector('textarea')?.focus({preventScroll: true});
    });
  }, []);

  // Only the in-memory article survives a lock. Re-entry requires a new same-actor ops check.
  useEffect(() => {
    function lock() {
      client.close();
      setApi(undefined);
      setPanel(null);
      setLocked(true);
      setBusy(false);
      pending.current = false;
    }
    const client = createDesk(actorId, lock);
    const unsub = subscribeAccountInvalidation(next => {if (next !== actorId) lock();});
    function pageShow(event: PageTransitionEvent) { if (event.persisted) lock(); }
    window.addEventListener('pageshow', pageShow);
    async function start() {
      setBusy(true);
      try {
        if (retry) await client.list(locale, 'workspace', '', 0);
        else if (first) {
          const detail = await client.get(first);
          if (client.active()) setDoc(article(detail));
        }
        if (client.active()) {setApi(client); setLocked(false);}
      } catch (e) {
        if (!client.active()) return;
        if (retry) {lock(); return;}
        setError(message(e, t));
        setApi(client);
      } finally {
        if (client.active()) setBusy(false);
      }
    }
    void start();
    return () => {client.close(); unsub(); window.removeEventListener('pageshow', pageShow);};
  }, [actorId, first, locale, retry, t]);

  function discard() {
    return !pending.current && (!dirty || window.confirm(t('Discard unsaved article changes?', '放棄尚未儲存的文章修改？')));
  }
  function begin() {
    if (!api?.active() || pending.current) return false;
    pending.current = true;
    setBusy(true); setError(''); setNotice(''); setConflict(false);
    return true;
  }
  function finish(client: Desk) {
    if (client.active()) {pending.current = false; setBusy(false);}
  }

  async function open(key: Key, source?: typeof edition) {
    if (!api || !discard() || !begin()) return;
    setShowLibrary(false);
    try {
      const result = await api.get(key);
      if (api.active()) resetView(article(result, source));
    } catch (e) {
      if (!api.active()) return;
      if (source && e instanceof DeskError && e.message === 'NOT_FOUND') {
        resetView(blank(key.locale, source, doc.detail.languages));
        setNotice(t('No translation yet. Fill in a new draft.', '尚未有譯文，請填寫新草稿。'));
      } else setError(message(e, t));
    } finally {finish(api);}
  }

  function identify(changes: Partial<Key>) {
    if (doc.fresh) {
      setError(''); setConflict(false);
      setDoc({...doc, detail: {...doc.detail, edition: {...edition, ...changes}}});
    }
  }
  function switchLanguage(next: Key['locale']) {
    if (doc.fresh) {identify({locale: next}); return;}
    // Always read the exact destination. The language list is only a hint.
    const source = edition.revision === 0 && !edition.imported ? doc.source : edition;
    void open({...identity(edition), locale: next}, source?.locale === next ? undefined : source);
  }

  function update(changes: Partial<Draft>) {
    setDoc({...doc, draft: {...doc.draft, ...changes}});
    setNotice('');
  }
  function selectPhoto(photo: Photo | null) {
    if (photo?.id !== doc.photo?.id && doc.draft.alt && !window.confirm(t('Replace the photo and clear its alternative text?', '更換相片並清除其替代文字？'))) return;
    setDoc({...doc, photo, draft: {...doc.draft, photoId: photo?.id ?? null, alt: photo?.id === doc.photo?.id ? doc.draft.alt : ''}});
    setPanel(null);
    setNotice('');
  }

  async function write(action: Action, fromRevision?: number): Promise<boolean> {
    if (!api || pending.current || !api.active()) return false;
    if (action === 'save') {
      if (!validSlug(edition.slug)) {
        editor.current?.querySelector<HTMLInputElement>('[aria-describedby="slug-hint"]')?.focus();
        setError(t('Enter a valid article ID in Article details.', '請在文章資料輸入有效的文章識別碼。'));
        return false;
      }
      const over = tooLong(doc.draft);
      if (over) {
        setError(fieldNames(t)[over] + ' · ' + t('Maximum characters', '字數上限') + ' ' + limits[over]);
        return false;
      }
      if (changedOriginal(doc) && !window.confirm(t(
        'Save these changes? Edited sections can lose formatting and inline links. The original source stays intact.',
        '儲存這些修改？已修改的段落可能失去格式和行內連結。原始來源仍會保留。'))) return false;
    } else if (!saved || (action === 'review' && !canReview(doc)) ||
      (action === 'publish' && edition.state !== 'review') || (action === 'withdraw' && !edition.live)) return false;
    if (!begin()) return false;
    setPanel(null);
    try {
      // Revision zero also represents an unedited import. Never claim one as a new article.
      if (action === 'save' && !edition.revision && !edition.imported) {
        try {
          await api.get(edition);
          throw new DeskError('CONFLICT');
        } catch (e) {
          if (!(e instanceof DeskError) || e.message !== 'NOT_FOUND') throw e;
        }
      }
      const detail = await api.write(writePayload(doc, action, fromRevision));
      if (!api.active()) return false;
      setDoc(article(detail, doc.source));
      if (!navigationPending()) address(detail.edition);
      setRefresh(n => n + 1);
      setNotice({
        save: t('Draft saved', '草稿已儲存'), review: t('Submitted for review', '已送審'),
        publish: t('Published', '已發佈'), withdraw: t('Withdrawn', '已下架'), restore: t('Restored to draft', '已還原為草稿'),
      }[action]);
      return true;
    } catch (e) {
      if (api.active()) {setError(message(e, t)); setConflict(e instanceof DeskError && e.message === 'CONFLICT');}
      return false;
    } finally {finish(api);}
  }
  const navigationPending = useUnsavedDraftGuard({
    kind: 'creator', scopeKey: actorId, dirty, busy,
    saveLatest: () => write('save'),
  });

  function close() {setPanel(null);}
  if (locked) return <section className={s.empty} role="alert">
    <p>{t('Access changed. Sign back in with the original operations account to resume this tab.',
      '帳戶權限已變更。請以原本的營運帳戶重新登入，再返回此分頁。')}</p>
    <button disabled={busy} onClick={() => setRetry(n => n + 1)}>{t('Check access again', '重新確認權限')}</button>
  </section>;
  if (!api) return <p role="status">{t('Opening editorial desk…', '正在載入編輯室…')}</p>;

  const showSave = dirty || !edition.revision || edition.state === 'withdrawn';
  const allowSave = !busy && (dirty || original || edition.state === 'withdrawn');
  return <div className={s.workspace} onKeyDown={event => {
    if (event.key === 'Escape' && showLibrary && !panel) toggleLibrary(false);
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (showSave && allowSave && !panel && !showLibrary) void write('save');
    }
  }}>
    <Library api={api} t={t} startLocale={first?.locale ?? locale} selected={edition} refresh={refresh} busy={busy}
      visible={showLibrary} hide={() => toggleLibrary(false)} open={key => void open(key)}
      create={lang => {if (discard()) resetView(blank(lang));}}/>
    <div className={s.editor} data-hidden={showLibrary} aria-busy={busy}>
      <div className={s.toolbar}>
        <div className={s.row}>
          <button className={s.mobile} ref={libraryTrigger} aria-controls="library" onClick={() => toggleLibrary(true)}><Icon name="library"/>{t('Articles', '文章')}</button>
          <Status t={t} live={edition.live} state={original ? 'imported' : edition.state}/>
          {edition.revision > 0 && <small>v{edition.revision}</small>}
          <small role="status">{busy ? t('Working…', '處理中…') : dirty ? t('Unsaved', '未儲存') :
            notice || (edition.updatedAt && formatDate(edition.updatedAt, locale))}</small>
        </div>
        <div className={s.row}>
          {doc.detail.history.length > 0 && <button disabled={busy} onClick={() => setPanel('history')}><Icon name="history"/>{t('History', '記錄')}</button>}
          <button disabled={busy} onClick={() => setPanel('preview')}><Icon name="preview"/>{t('Preview', '預覽')}</button>
          {edition.live && edition.revision > 0 && <button className={s.warnButton} disabled={busy || dirty}
            onClick={() => setPanel({action: 'withdraw'})}>{t('Withdraw', '下架')}</button>}
          {showSave ? <button className={s.orange} disabled={!allowSave}
            aria-keyshortcuts="Control+s Meta+s" onClick={() => void write('save')}>{t('Save draft', '儲存草稿')}</button>
            : edition.state === 'draft' ? <button className={s.orange} disabled={busy || !canReview(doc)}
              onClick={() => void write('review')}>{t('Submit for review', '送審')}</button>
            : edition.state === 'review' && <button className={s.orange} disabled={busy}
              onClick={() => setPanel({action: 'publish'})}>{t('Publish', '發佈')}</button>}
        </div>
      </div>
      {error && <div className={s.warning} role="alert">{error}
        {conflict && <button disabled={busy} onClick={() => void open(edition)}>{t('Load latest', '載入最新版本')}</button>}
        <button onClick={() => setError('')} aria-label={t('Dismiss', '關閉訊息')}><Icon name="close"/></button>
      </div>}
      <div ref={editor} className={s.scroll}>
        <ArticleEditor doc={doc} t={t} busy={busy} aiEnabled={aiEnabled} update={update} identify={identify}
          switchLanguage={switchLanguage} photos={() => setPanel('photos')} remove={() => selectPhoto(null)} assist={() => setPanel('assist')}/>
      </div>
    </div>
    {panel === 'photos' && <Photos t={t} api={api} choose={selectPhoto} close={close} selected={doc.draft.photoId}
      changed={photo => {if (photo.id === doc.draft.photoId) setDoc({...doc, photo});}}/>}
    {panel === 'assist' && aiEnabled && <Assist t={t} api={api} doc={doc} close={close} apply={changes => {update(changes); close();}}/>}
    {panel === 'preview' && <Preview t={t} doc={doc} close={close}/>}
    {panel === 'history' && <History t={t} doc={doc} locale={locale} close={close} dirty={dirty}
      restore={version => setPanel({action: 'restore', version})}/>}
    {panel && typeof panel === 'object' && <Confirm t={t} doc={doc} close={close} decision={panel}
      confirm={() => void write(panel.action, panel.action === 'restore' ? panel.version.revision : undefined)}/>}
  </div>;
}
