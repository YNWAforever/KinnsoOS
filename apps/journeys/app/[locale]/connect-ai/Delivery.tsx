'use client';

import {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Icon} from '../../travel/ui';
import {Copy, Review, message, type ReviewProps} from './Review';
import {proposalPreview, translate, type Owner, type ProposalPreview} from './preview';
import styles from './connect.module.css';

type Kind = 'trip' | 'guide';
type Connection = {
  id: string; kind: Kind; label: string; createdAt: string; expiresAt: string;
  lastUsedAt: string | null; revokedAt: string | null;
};
type Receipt = {id: string; connectionId: string; createdAt: string; draft: unknown};
type Inbox = {actorId: string; enabled: boolean; connections: Connection[]; drafts: Receipt[]};
type Action = {action:'connect'; label:string; kind:Kind} | {action:'discard'|'revoke'; id:string};
type Props = ReviewProps & {owner: Owner; origin:string; checkInbox:()=>Promise<boolean>};

async function request(actorId: string, action?: Action) {
  const response = await fetch('/api/agent-connections', {
    method: action ? 'POST' : 'GET', cache:'no-store', redirect:'error', mode:'same-origin',
    headers: {'X-Kinnso-Intent-Actor':actorId, ...(action && {'Content-Type':'application/json'})},
    body: action && JSON.stringify(action),
  });
  if (!response.ok) throw Error(String(response.status));
  const {ok, data} = await response.json();
  if (!ok || !data) throw Error('unavailable');
  if (!action && data.actorId !== actorId) throw Error('401');
  return data;
}

export function Delivery({owner, origin, checkInbox, locale, verify, locked}: Props) {
  const t = translate(locale);
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<Kind>('trip');
  const [consent, setConsent] = useState(false);
  const [discard, setDiscard] = useState('');
  const [selected, setSelected] = useState<{id:string; preview:ProposalPreview} | null>(null);
  const [expires, setExpires] = useState('');
  const [copying, setCopying] = useState(false);
  const secret = useRef('');
  const [manual, setManual] = useState<'off' | 'offer' | 'visible'>('off');
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (manual !== 'visible' || !field.current) return;
    const input = field.current;
    input.value = secret.current;
    input.focus();
    input.select();
    return () => { input.value = ''; };
  }, [manual]);
  const generation = useRef(0);
  const keyVersion = useRef(0);
  const refreshAfterVerification = useRef(false);
  const endpoint = origin + '/mcp/inbox';
  const date = (value:string) => new Date(value).toLocaleString(locale, {dateStyle:'medium', timeStyle:'short'});
  const typeName = (value:Kind) => value === 'trip' ? t('Trip','行程') : t('Guide','攻略');

  const hideKey = useCallback(() => {
    keyVersion.current++;
    secret.current = '';
    setCopying(false);
    setManual('off');
    setExpires('');
  }, []);

  const refresh = useCallback(async () => {
    const version = ++generation.current;
    setBusy(true);
    setSelected(null);
    setDiscard('');
    setError('');
    try {
      const data: Inbox = await request(owner.id);
      if (version === generation.current) {
        refreshAfterVerification.current = false;
        setInbox(data);
      }
    } catch (reason) {
      if (version !== generation.current) return;
      setInbox(null);
      hideKey();
      if (reason instanceof Error && reason.message === '401') {
        if (!await checkInbox()) refreshAfterVerification.current = true;
      }
    } finally {
      if (version === generation.current) setBusy(false);
    }
  }, [owner.id, checkInbox, hideKey]);

  const invalidate = useCallback(() => {
    generation.current++;
    hideKey();
  }, [hideKey]);

  useEffect(() => {
    void refresh();
    function visibility() { if (document.hidden) hideKey(); }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hideKey);
    return () => {
      invalidate();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hideKey);
    };
  }, [refresh, hideKey, invalidate]);

  useEffect(() => {
    if (locked || !refreshAfterVerification.current) return;
    refreshAfterVerification.current = false;
    void refresh();
  }, [locked, refresh]);

  const validLabel = !!label.trim() && Array.from(label.trim()).length <= 50 &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(label);
  const canCreate = inbox?.enabled && validLabel && consent && (kind === 'trip' || owner.creator);

  async function act(action: Action) {
    if (busy || (action.action === 'connect' && !canCreate)) return;
    // Unmount the review before the delete can yield to a pending Studio check.
    if (action.action === 'discard' && selected?.id === action.id) setSelected(null);
    const version = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    hideKey();
    const issue = keyVersion.current;
    try {
      if (action.action === 'connect' && (!await verify(action.kind === 'guide') ||
          version !== generation.current || issue !== keyVersion.current)) return;
      const data = await request(owner.id, action);
      if (version !== generation.current) return;
      if (action.action === 'connect') {
        setConsent(false);
        setLabel('');
        if (issue === keyVersion.current && !document.hidden && await verify(action.kind === 'guide') &&
            version === generation.current && issue === keyVersion.current) {
          secret.current = data.token;
          setExpires(data.expiresAt);
        } else {
          setNotice(t('Key hidden. Disconnect it before creating a replacement.','金鑰已隱藏。請先中斷連接，再建立新金鑰。'));
        }
      } else {
        setNotice(action.action === 'discard' ? t('Draft discarded.','已刪除草稿。') :
          t('Disconnected. Delivered drafts remain in your inbox.','已中斷連接。收到的草稿仍保留在收件箱。'));
      }
      if (version === generation.current) await refresh();
    } catch (reason) {
      if (version !== generation.current) return;
      const code = reason instanceof Error ? reason.message : '';
      if (code === '401') {
        setInbox(null);
        setSelected(null);
        setDiscard('');
        if (!await checkInbox()) refreshAfterVerification.current = true;
        if (version !== generation.current) return;
      }
      setError(code === '429' ? t('Key limit reached. Check active keys or try later.','已達金鑰上限，請檢查有效金鑰或稍後再試。') :
        code === 'creator' ? message(reason, locale) :
        t('Could not confirm the change. Refresh to check your connections.','未能確認更改，請重新整理以查看連接狀態。'));
    } finally {
      if (version === generation.current) setBusy(false);
    }
  }

  async function copyKey() {
    const version = keyVersion.current;
    if (busy || copying || !secret.current || document.hidden) return;
    setError('');
    setCopying(true);
    try {
      if (manual === 'offer') {
        if (await verify(kind === 'guide') && version === keyVersion.current) setManual('visible');
        return;
      }
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        setManual('offer');
        return;
      }
      // WebKit needs write() in the click. Only release the data after the session check.
      const content = verify(kind === 'guide').then(ok => {
        if (!ok || version !== keyVersion.current || document.hidden || !secret.current) throw Error('session');
        return new Blob([secret.current], {type:'text/plain'});
      });
      // A denied clipboard may reject before the browser consumes its representation.
      void content.catch(() => {});
      await navigator.clipboard.write([new ClipboardItem({'text/plain':content})]);
      if (version !== keyVersion.current) return;
      hideKey();
      setNotice(t('Key copied and hidden. Paste it only in the secure Bearer token field.',
        '已複製並隱藏金鑰。請只貼在安全的 Bearer 權杖欄位。'));
    } catch {
      if (version !== keyVersion.current) return;
      if (manual === 'offer') setError(message(Error('session'), locale));
      else setManual('offer');
    } finally {
      if (version === keyVersion.current) setCopying(false);
    }
  }

  async function review(item: Receipt) {
    const version = ++generation.current;
    setSelected(null);
    setError('');
    setBusy(true);
    try {
      const preview = proposalPreview(item.draft, locale);
      if (!await verify(preview.review.draft.kind === 'guide') || version !== generation.current) return;
      setSelected({id:item.id,preview});
    } catch (reason) {
      if (version === generation.current) setError(message(reason,locale));
    } finally {
      if (version === generation.current) setBusy(false);
    }
  }

  return <section id="connections" className={styles.delivery} hidden={locked} aria-hidden={locked || undefined}>
    <div className={styles.heading}>
      <h2><Icon name="lock"/>{t('Private draft inbox','私人草稿收件箱')}</h2>
      <button className={styles.secondary} data-testid="agent-refresh" disabled={busy}
        onClick={() => {hideKey(); setNotice(''); void refresh();}}>{t('Refresh inbox','重新整理收件箱')}</button>
    </div>
    {owner.name && <p>{t('Signed in as ','登入帳戶為 ')}<bdi>{owner.name}</bdi></p>}
    {busy && <p role="status">{t('Checking…','核對中…')}</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {!inbox?.enabled && (!busy || inbox) && <p role="status">{t('Direct delivery is unavailable. You can still search public picks and open a JSON draft above.',
      '暫時未能直接投遞。你仍可在上方搜尋公開精選或開啟 JSON 草稿。')}</p>}
    {inbox && <div className={styles.columns}>
      <div className={styles.panel}>
        <h3>{t('Waiting for review','待審閱')} · {inbox.drafts.length}/20</h3>
        {!inbox.drafts.length && <p>{t('No drafts waiting. Refresh after your assistant receives a receipt.',
          '目前沒有待審閱的草稿。助手收到收據後，請重新整理收件箱。')}</p>}
        {inbox.drafts.map(item => {
          const source = inbox.connections.find(c => c.id === item.connectionId);
          return <article className={styles.item} data-testid="agent-receipt" data-receipt-id={item.id} key={item.id}>
            {source && <strong><bdi>{source.label}</bdi> · {typeName(source.kind)}</strong>}
            <p>{date(item.createdAt)}</p>
            <small>{t('Receipt','收據編號')} <code>{item.id}</code></small>
            <div className={styles.row}>
              <button className={styles.secondary} data-testid="agent-review" disabled={busy}
                onClick={() => void review(item)}>{t('Review draft','審閱草稿')}</button>
              <button className={styles.link} data-testid="agent-discard" disabled={busy}
                onClick={() => setDiscard(item.id)}>{t('Discard','刪除')}</button>
            </div>
            {discard === item.id && <>
              <p>{t('Permanently delete this draft from your inbox?','永久刪除收件箱內的這份草稿？')}</p>
              <div className={styles.row}>
                <button className={styles.secondary} data-testid="agent-discard-confirm" disabled={busy}
                  onClick={() => void act({action:'discard',id:item.id})}>{t('Delete draft','確認刪除')}</button>
                <button className={styles.link} onClick={() => setDiscard('')}>{t('Cancel','取消')}</button>
              </div>
            </>}
            {selected?.id === item.id && <Review preview={selected.preview} owner={owner} locale={locale} verify={verify}/>}
          </article>;
        })}
      </div>
      <div className={styles.panel}>
        <h3>{t('Connected agents','已連接的 AI 助手')}</h3>
        {inbox.enabled && <>
          <p>{t('A personal, write-only delivery key allows one type of draft for 24 hours. Anyone with the key can send drafts. They cannot read your account, book, pay, edit or publish.',
            '個人投遞金鑰只可寫入，有效期為 24 小時。任何持有金鑰的人都可投遞指定類別的草稿，但不能讀取帳戶、預訂、付款、編輯或發佈。')}</p>
          <p>{t('Up to 3 active keys, 10 new keys per 24 hours and 20 pending drafts.','最多同時持有 3 把有效金鑰，每 24 小時可建立 10 把，待審閱草稿上限為 20 份。')}</p>
          <div className={styles.endpoint}><code>{endpoint}</code><Copy locale={locale} value={endpoint} label={t('Copy inbox URL','複製收件箱網址')}/></div>
          <p>{t('Use only a trusted client with secure Authorization: Bearer support. Never paste a key or browser cookies into chat or a URL.',
            '只使用支援安全設定 Authorization: Bearer 的可信任應用程式。切勿將金鑰或瀏覽器 Cookie 貼到對話或網址。')}</p>
          {expires ? <div className={styles.review}>
            <p role="status">{t('Key ready. Expires ','金鑰已建立，失效時間為 ')}{date(expires)}</p>
            <p>{t('Copy once before leaving this tab. The key will be hidden when you switch tabs.','請在離開分頁前複製一次。切換分頁後，金鑰會隱藏。')}</p>
            {manual === 'offer' && <p role="status">{t('Automatic copy is unavailable. Show the key only on a private screen.',
              '未能自動複製。請確保只有你能看到螢幕才顯示金鑰。')}</p>}
            {manual === 'visible' && <label>{t('Delivery key · copy the selected text, then hide the key','投遞金鑰 · 請複製已選取的文字，然後隱藏金鑰')}
              <input ref={field} readOnly autoComplete="off" spellCheck={false} data-testid="agent-manual-key"
                onFocus={e=>e.currentTarget.select()} onClick={e=>e.currentTarget.select()}/>
            </label>}
            <div className={styles.row}>
              {manual !== 'visible' && <button className={styles.primary} data-testid={manual === 'offer' ? 'agent-show-key' : 'agent-copy-key'}
                disabled={busy || copying} onClick={copyKey}>{manual === 'offer' ? t('Show key for manual copy','顯示金鑰以手動複製') : t('Copy delivery key','複製投遞金鑰')}</button>}
              <button className={styles.link} onClick={hideKey}>{t('Hide key','隱藏金鑰')}</button>
            </div>
          </div> : <>
            <label>{t('Assistant label','助手名稱')}
              <input data-testid="agent-label" autoComplete="off" value={label} disabled={busy} maxLength={100}
                onChange={e=>{setConsent(false);setLabel(e.target.value);}}/>
            </label>
            {label && !validLabel && <p role="alert">{t('Use 1–50 printable characters.','請輸入 1 至 50 個可顯示的字元。')}</p>}
            <small>{t('Your label only. Kinnso does not verify the assistant’s identity.','這是你自訂的名稱，Kinnso 未有核實助手身份。')}</small>
            <label>{t('Draft type','草稿類別')}
              <select data-testid="agent-kind" value={kind} disabled={busy} onChange={e=>{
                setConsent(false); setKind(e.target.value === 'guide' ? 'guide' : 'trip');
              }}>
                <option value="trip">{typeName('trip')}</option>
                {owner.creator && <option value="guide">{typeName('guide')}</option>}
              </select>
            </label>
            <label className={styles.check}>
              <input type="checkbox" data-testid="agent-consent" checked={consent} disabled={busy || !validLabel}
                onChange={e=>setConsent(e.target.checked)}/>
              <span>{t('Allow ','允許 ')}<bdi>{label.trim() || t('this assistant','此助手')}</bdi>
                {kind === 'trip' ? t(' to send trip drafts only.',' 只投遞行程草稿。') : t(' to send guide drafts only.',' 只投遞攻略草稿。')}</span>
            </label>
            <button className={styles.primary} data-testid="agent-create" disabled={busy || !canCreate}
              onClick={()=>void act({action:'connect',kind,label:label.trim()})}>{t('Create delivery key','建立投遞金鑰')}</button>
          </>}
        </>}
        {!!inbox.connections.length && <p>{t('Disconnecting blocks future deliveries. Existing drafts stay until you discard them.',
          '中斷連接後，助手無法再投遞。已收到的草稿會保留，直至你將其刪除。')}</p>}
        {inbox.connections.map(c => {
          const unrevoked = c.revokedAt === null;
          return <article key={c.id} className={styles.item} data-testid="agent-connection">
            <strong><bdi>{c.label}</bdi> · {typeName(c.kind)}</strong>
            <p>{t('Created ','建立於 ')}{date(c.createdAt)}<br/>
              {c.lastUsedAt ? t('Last used ','上次使用時間 ')+date(c.lastUsedAt) : t('Never used','尚未使用')}<br/>
              {c.revokedAt ? t('Disconnected ','已中斷連接 ')+date(c.revokedAt) :
                t('Expires ','失效時間 ')+date(c.expiresAt)}</p>
            {unrevoked && <button className={styles.secondary} data-testid="agent-disconnect" disabled={busy}
              onClick={()=>void act({action:'revoke',id:c.id})}>{t('Disconnect','中斷連接')}</button>}
          </article>;
        })}
      </div>
    </div>}
  </section>;
}
