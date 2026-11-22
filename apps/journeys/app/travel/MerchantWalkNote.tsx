'use client';
import {useEffect, useRef, useState} from 'react';
import {request} from '../../lib/trips/repository';
import {ShopNoteFields, ShopStopPreview, type ShopStop} from '../../lib/walks/ShopStopPreview';
import {useApp} from './ui';

type Branch = {id:string; name:string};
type Note = {revision:number; note:string|null; expiresAt:string|null};
type BranchNote = Note & {previews:ShopStop[]};
const endpoint = '/api/merchant/walk-note';
const cityInput = (iso:string|null) => iso ? new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0,16) : '';

export function MerchantWalkNote({actorId, merchantId, branches, locked, onLockChange}: {actorId:string; merchantId:string; branches:Branch[]; locked:boolean; onLockChange:(locked:boolean)=>void}) {
  const {t} = useApp();
  const [selected, select] = useState('');
  const branch = branches.find(item => item.id === selected);
  return <section className="k-card k-collab-card" id="merchant-walk-note"><h2>{t('Visitor updates for walk stops','步行路線分店消息')}</h2>
    <label>{t('Branch','分店')}<select disabled={locked} value={branch?.id ?? ''} onChange={event => select(event.target.value)}>
      <option value="">{t('Select a branch','選擇分店')}</option>{branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    {branch && <BranchEditor key={actorId+merchantId+branch.id} actorId={actorId} merchantId={merchantId} branch={branch} onLockChange={onLockChange}/>}
  </section>;
}

function BranchEditor({actorId, merchantId, branch, onLockChange}: {actorId:string; merchantId:string; branch:Branch; onLockChange:(locked:boolean)=>void}) {
  const {t,locale} = useApp();
  const [saved, setSaved] = useState<BranchNote|null>(null);
  const [text,setText] = useState(''), [until,setUntil] = useState('');
  const [load,setLoad] = useState(0), [error,setError] = useState(''), [message,setMessage] = useState('');
  const [saving,setSaving] = useState(false), [uncertain,setUncertain] = useState(false);
  const intent = useRef<{merchantId:string;branchId:string;revision:number;requestId:string;note:string|null;expiresAt:string|null}|null>(null);
  const writing = useRef(false);
  useEffect(() => { onLockChange(saving || uncertain); return () => onLockChange(false); }, [saving, uncertain, onLockChange]);
  useEffect(() => {
    const controller = new AbortController();
    setError(''); setSaved(null); setMessage('');
    void request<BranchNote>(endpoint+'?'+new URLSearchParams({merchantId,branchId:branch.id}), 'GET', undefined, controller.signal, actorId).then(result => {
      if (controller.signal.aborted) return;
      if (!result.ok) { setError(result.code); return; }
      setSaved(result.data); setText(result.data.note ?? ''); setUntil(cityInput(result.data.expiresAt));
    });
    return () => controller.abort();
  }, [actorId,merchantId,branch.id,load]);
  const expires = until && until === cityInput(saved?.expiresAt ?? null) ? saved?.expiresAt : until ? new Date(until+':00+08:00').toJSON() : null;
  const dirty = !!saved && ((saved.note ?? '') !== text.trim() || cityInput(saved.expiresAt) !== until);
  const reload = () => setLoad(value => value + 1);
  async function save(clear:boolean) {
    if (!saved || writing.current || error === 'CONFLICT') return;
    if (!clear && !intent.current && (!text.trim() || !expires || Date.parse(expires) <= Date.now())) { setError('INVALID'); return; }
    intent.current ??= {merchantId,branchId:branch.id,revision:saved.revision,requestId:crypto.randomUUID(),note:clear ? null : text.trim(),expiresAt:clear ? null : expires!};
    writing.current = true; setSaving(true); setError(''); setMessage('');
    const result = await request<Note>(endpoint,'POST',intent.current,undefined,actorId);
    writing.current = false; setSaving(false); setUncertain(!result.ok && result.code === 'UNAVAILABLE');
    if (!result.ok) {
      setError(result.code);
      if (result.code !== 'UNAVAILABLE') intent.current = null;
      if (result.code === 'AUTH_REQUIRED' || result.code === 'FORBIDDEN') setSaved(null);
      return;
    }
    intent.current = null; setSaved({...saved,...result.data}); setText(result.data.note ?? ''); setUntil(cityInput(result.data.expiresAt));
    setMessage(result.data.note ? t('Branch update published.','已發佈分店消息。') : t('Branch update removed.','已移除分店消息。'));
  }
  return <>
    {!saved && !error && <p role="status">{t('Loading branch update…','正在載入分店消息…')}</p>}
    {error && <p role="alert">{error === 'CONFLICT' ? t('Another operator saved a change. Reload to review it.','另一位操作員已儲存修改，請重新載入核對。') : error === 'INVALID' ? t('Enter a note and a future expiry time.','請填寫消息及未來的到期時間。') : error === 'FORBIDDEN' || error === 'AUTH_REQUIRED' ? t('Current branch access is required.','需要目前分店的操作權限。') : t('The request could not be confirmed.','未能確認請求結果。')}</p>}
    {error && !uncertain && (!saved || error === 'CONFLICT') && <button type="button" className="k-btn" onClick={reload}>{t('Reload saved update','重新載入已儲存的消息')}</button>}
    {saved && !saved.previews.length && <p>{t('This branch has no linked stop on a current pilot walk.','目前的試行步行路線未有連結此分店的站點。')}</p>}
    {saved && (saved.previews.length > 0 || saved.note) && <form onSubmit={event => {event.preventDefault(); void save(false);}}>
      <ShopNoteFields locale={locale} text={text} until={until} disabled={saving || uncertain || error === 'CONFLICT'} onText={value=>{setText(value);setMessage('');}} onUntil={value=>{setUntil(value);setMessage('');}}/>
      {saved.previews.length > 0 && <div className="os-destination-walk os-walk-draft"><h3>{t('Walk stop preview','路線站點預覽')}</h3>{saved.previews.map(stop => <ShopStopPreview key={stop.walkId+stop.stopId} stop={stop} branchName={branch.name} text={text} expiresAt={expires} locale={locale}/>)}</div>}
      <div className="k-actions"><button type="submit" className="k-btn primary" disabled={saving || error === 'CONFLICT' || (!uncertain && (!dirty || !text.trim() || !until || !saved.previews.length))}>{uncertain ? t('Retry same change','重試相同修改') : t('Publish branch update','發佈分店消息')}</button>
      {saved.note && <button type="button" className="k-btn" disabled={saving || uncertain || error === 'CONFLICT'} onClick={()=>void save(true)}>{t('Remove published update','移除已發佈消息')}</button>}</div>
    </form>}
    {message && <p role="status">{message}</p>}
  </>;
}
