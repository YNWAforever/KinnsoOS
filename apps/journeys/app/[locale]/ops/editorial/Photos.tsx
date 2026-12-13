import {useEffect, useState, type FormEvent} from 'react';
import type {Photo} from '../../../../lib/newsroom/contracts';
import {DeskError, type Desk} from './client';
import {Dialog, Icon} from './Controls';
import type {T} from './model';
import s from './editorial.module.css';

export function Cover({photo, alt}: {photo: Photo; alt: string}) {
  return <img src={'/api/ops/editorial/photos/' + encodeURIComponent(photo.id)}
    loading="lazy" width={photo.width} height={photo.height} alt={alt}/>;
}

type Picker = {api: Desk; t: T; choose: (photo: Photo) => void};
function Collection({api, t, choose, manage}: Picker & {manage: (photo: Photo) => void}) {
  const [photos, setPhotos] = useState<Photo[]>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    api.photos(controller.signal).then(data => {
      if (!controller.signal.aborted) setPhotos(data.filter(p => !p.retired));
    }).catch(() => {if (!controller.signal.aborted) setError(true);});
    return () => controller.abort();
  }, [api, retry]);

  if (error) return <div role="alert">{t('Unable to load photos.', '無法載入相片。')}
    <button onClick={() => setRetry(n => n + 1)}>{t('Retry', '重試')}</button></div>;
  if (!photos) return <p role="status">{t('Loading photos…', '正在載入相片…')}</p>;
  const shown = photos.filter(p => [p.filename, p.credit, p.source, p.license].some(x => x.toLowerCase().includes(query.toLowerCase())));
  return <>
    <input type="search" value={query} autoComplete="off" onChange={e => setQuery(e.target.value)}
      aria-label={t('Filter photos', '篩選相片')} placeholder={t('File name, credit or source', '檔案名稱、署名或來源')}/>
    {!shown.length && <p role="status">{t('No matching photos. Upload a new image or change the filter.', '找不到相符相片。請上載相片或修改篩選條件。')}</p>}
    <div className={s.grid}>{shown.map(p => <div key={p.id}>
      <button onClick={() => choose(p)}>
        <Cover photo={p} alt=""/>
        <strong>{p.filename}</strong>
        <small>{p.width} × {p.height} · {p.credit}</small>
        <small>{p.license} · {p.source}</small>
      </button>
      <button onClick={() => manage(p)} aria-label={t('Manage rights', '管理授權') + ' · ' + p.filename}>
        {t('Manage rights', '管理授權')}
      </button>
    </div>)}</div>
  </>;
}

export function Photos({api, t, choose, close, changed, selected}: Picker & {
  close: () => void; changed: (photo: Photo) => void; selected: string | null;
}) {
  const [mode, setMode] = useState<'browse' | 'upload' | Photo>('browse');
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const editing = typeof mode === 'object' ? mode : null;
  const upload = mode === 'upload';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  function leave() {
    return !busy && (!dirty || window.confirm(t('Discard unsaved photo details?', '放棄尚未儲存的相片資料？')));
  }
  function show(next: typeof mode, status = '') {
    setError('');
    setNotice(status);
    setDirty(false);
    setMode(next);
  }
  function failed(e: unknown) {
    if (e instanceof DeskError && e.message === 'CONFLICT') {
      setError(t('This photo is in use. Its rights and availability have not changed.',
        '此相片正在使用中，授權及供應狀態維持不變。'));
    } else if (e instanceof DeskError && e.message === 'NOT_FOUND') {
      setError(t('Photo no longer available. Return to the library to refresh.', '相片已停用。請返回相片庫更新清單。'));
    } else {
      setError(t('Could not confirm the change. Check the photo and rights details before retrying.',
        '未能確認修改。請先核對相片及授權資料，再重試。'));
    }
  }

  async function retire() {
    if (!editing || busy || selected === editing.id || dirty) return;
    if (!window.confirm(t('Retire this unused photo from the shared library? Editors will no longer be able to select it.',
      '確認從共用相片庫停用這張未使用的相片？編輯將無法再選取它。') + '\n' + editing.filename)) return;
    setBusy(true); setError('');
    try {
      const result = await api.retire(editing.id);
      if (result.id !== editing.id || !result.retired) throw Error();
      if (api.active()) show('browse', t('Photo retired', '相片已停用'));
    } catch (e) {failed(e);}
    finally {setBusy(false);}
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    if (form.get('confirmed') !== 'true') return;
    if (editing) {
      setBusy(true); setError('');
      try {
        const result = await api.rights(editing.id, {
          credit: String(form.get('credit')), source: String(form.get('source')), license: String(form.get('license')),
        });
        if (result.id !== editing.id || result.retired) throw Error();
        if (api.active()) {changed(result); show('browse', t('Rights updated', '授權已更新'));}
      } catch (e) {failed(e);}
      finally {setBusy(false);}
      return;
    }
    if (!upload) return;
    const file = form.get('file');
    if (!(file instanceof File) || !file.size || file.size > 4_000_000) {
      setError(t('Choose an image up to 4 MB.', '請選擇不超過 4 MB 的相片。'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const photo = await api.upload(form);
      if (api.active()) {show('browse', t('Uploaded', '已上載')); choose(photo);}
    } catch {
      setError(t('Upload failed. Check the file and rights details before retrying.', '上載失敗，請確認檔案及版權資料後重試。'));
    } finally {
      setBusy(false);
    }
  }
  return <Dialog t={t} title={editing ? t('Manage rights', '管理授權') : t('Cover photo', '封面相片')}
    close={() => {if (leave()) close();}} busy={busy}>
    {editing ? <div className={s.management}>
      <Cover photo={editing} alt=""/><strong>{editing.filename}</strong>
      <button disabled={busy} onClick={() => {if (leave()) show('browse');}}>{t('Back to photos', '返回相片庫')}</button>
    </div> : <div className={s.segment}>
      <button disabled={busy} aria-pressed={!upload} onClick={() => {if (leave()) show('browse');}}><Icon name="photo"/>{t('Browse photos', '瀏覽相片')}</button>
      <button disabled={busy} aria-pressed={upload} onClick={() => {if (!upload) show('upload');}}><Icon name="plus"/>{t('Upload', '上載')}</button>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {mode === 'browse' ? <Collection api={api} t={t} choose={choose} manage={p => show(p)}/> :
    <form onSubmit={submit} onChange={event => {
      setDirty(true);
      const confirmed = event.currentTarget.elements.namedItem('confirmed');
      if (confirmed instanceof HTMLInputElement && event.nativeEvent.target !== confirmed) confirmed.checked = false;
    }} autoComplete="off">
      <fieldset disabled={busy} className={s.stack}>
        {upload && <><label>{t('Photo file', '相片檔案')}
          <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required/>
        </label>
        <small>{t('Still JPEG, PNG or WebP · Up to 4 MB and 24 megapixels', '靜態 JPEG、PNG 或 WebP · 最多 4 MB 及 2,400 萬像素')}</small></>}
        <label>{t('Credit', '署名')}<input name="credit" defaultValue={editing?.credit} required maxLength={200}/></label>
        <label>{t('Source or HTTPS link', '來源或 HTTPS 連結')}<input name="source" defaultValue={editing?.source} required maxLength={500}/></label>
        <label>{t('License', '授權條款')}<input name="license" defaultValue={editing?.license} required maxLength={200}/></label>
        <label className={s.check}><input required type="checkbox" name="confirmed" value="true"/>
          {t('I confirm we have permission to publish this photo with the credit and license above.', '我確認已取得發佈此相片的權限，並遵守以上署名及授權條款。')}
        </label>
        {error && <p role="alert">{error}</p>}
        <button className={s.orange}>{busy ? t('Working…', '處理中…') : editing
          ? t('Confirm rights update', '確認更新授權') : t('Upload and select', '上載並選取')}</button>
        {editing && <>
          <button type="button" className={s.warnButton} disabled={selected === editing.id || dirty}
            onClick={retire}>{t('Retire photo', '停用相片')}</button>
          {selected === editing.id ? <small>{t('Remove this cover from the current draft before retiring it.', '請先移除目前草稿的封面，再停用此相片。')}</small>
            : dirty && <small>{t('Save or discard changes before retiring.', '請先儲存或放棄修改，再停用相片。')}</small>}
        </>}
      </fieldset>
    </form>}
  </Dialog>;
}
