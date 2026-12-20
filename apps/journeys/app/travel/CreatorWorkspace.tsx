'use client';
import type { StarterCoverageRoute } from '../../lib/studio/starter-coverage';
import type {GuideCompletionProps} from './GuideCompletion';
import { StarterCoverage } from './StarterCoverage';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type {StudioGuideIntent} from '../../lib/studio/guide-editor';
import {CreatorContentStatus} from './CreatorContentStatus';
import {DraftAttestation} from './DraftAttestation';
import {AvailabilityPanel} from './AvailabilityPanel';
import {GuidePricePanel} from './GuidePricePanel';
import type {StudioGuideBinding} from '../../lib/studio/contracts';
import {clearProfileDraft,cleanProfile,profileByteLength,profileWithinLimits,readProfileDraft,writeProfileDraft} from '../../lib/creators/profile-draft';
import {checkIdentity,identityMessage,normalizeHandle} from '../../lib/creators/identity';
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useApp } from './ui';
import {WorldStopDirectory, WorldStopPicker, WorldStopSummary, suggestedPlace} from './WorldStopPicker';
import {WalkScouting} from './WalkScouting';
import {completeDirections} from '../../lib/walks/field-directions';
import { creators, emptyDraft, emptyProfile, type CreatorProgress, type DestinationOption, type DraftPayload, type GuideDraft, type Profile, type WalkSupport } from '../../lib/creators/contracts';
import { PLATFORMS } from '../../lib/creators/handles';
import { subscribeAccountInvalidation } from '../../lib/trips/local-drafts';
import {CreatorAvatar} from './CreatorAvatar';
import {CreatorCollaborationTasks} from './CreatorCollaborationTasks';
import {CreatorWalkRoutes} from './CreatorWalkRoutes';
import {CreatorPerformance} from './CreatorPerformance';
import {CreatorBookingInbox} from './CreatorBookingInbox';
import {WorkspaceServiceState} from './WorkspaceServiceState';
import {useUnsavedDraftGuard} from './UnsavedDraftGuard';
import {parseGuideStarter, starterDraft, sameValue, publicationReadiness,formatTimeOfDay,parseTimeOfDay,moveDay,moveStop,removeStop,moved,
 forgetGuide, readGuideRecovery, rememberGuide, sameAuthoredDraft, withoutEditorIds, type GuideRecovery} from '../../lib/creators/editor-operations';

export function CreatorWorkspace({ path, actorId, enabled, starterQuery, starterShelf, starterCoverage }: {
 path: string; actorId: string | null; enabled: boolean; starterQuery?: string; starterShelf?: ReactNode;
 starterCoverage?: readonly StarterCoverageRoute[];
}) {
 const { t, href, locale } = useApp();
 const [progress, setProgress] = useState<CreatorProgress | null>(null), [error, setError] = useState(''), [validAccount, setValidAccount] = useState(true), [confirmOpen, setConfirmOpen] = useState(false);
 const [readVersion,setReadVersion]=useState(0);
 const [guideError, setGuideError] = useState('');
 const router = useRouter(), activeAccount = useRef<string | null>(null);
 const shelfRoute = path === 'studio' || path === 'studio/guides';
 const starter = path === 'studio/guides/new' && starterQuery && parseGuideStarter(new URLSearchParams(starterQuery))
   ? starterQuery : undefined;
 const returnPath = href(path) + (starter ? '?' + starter : '');
 function markProfileConfirmed(published: boolean, identity: { displayName: string; handle: string }, savedProfile: Profile) {
  if (activeAccount.current !== actorId) return;
  setConfirmOpen(false);
  // Completion activates the account; publication is a separate explicit command.
  setProgress(current => current ? { ...current, step: 'done', profileReady: true, profilePublished: published, profile: savedProfile, displayName: identity.displayName, handle: identity.handle } : current);
  if (shelfRoute && !published && progress && progress.step !== 'done') router.refresh();
 }
 useEffect(() => {
  setProgress(null); setError(''); setGuideError(''); setValidAccount(true); setConfirmOpen(false);
  if (!actorId || !enabled) return;
  let active = true; let timer: ReturnType<typeof setTimeout>;
  activeAccount.current = actorId;
  const unsubscribe = subscribeAccountInvalidation(next => {
   if (next === actorId) return;
   active = false;
   activeAccount.current = null;
   setProgress(null);
   setValidAccount(false);
  });
  async function load() {
   const r = await creators.progress(); if (!active) return;
   if (!r.ok) { setError(r.code); return; }
   setProgress(r.data); setError('');
   if (r.data.step === 'progress' || r.data.step === 'wait' || (r.data.step === 'review' && !r.data.profileReady)) timer = setTimeout(load, 2000);
  }
  void load(); return () => { active = false; activeAccount.current = null; clearTimeout(timer); unsubscribe(); };
 }, [actorId, enabled, readVersion]);
 if (!enabled) return <section className="k-page"><h1>{t('Your creator studio', '你的創作工作室')}</h1><p role="status">{t('Creator publishing is not connected yet.', '創作者發布服務尚未接通。')}</p><Link className="k-btn" href={href('explore')}>{t('Explore guides','探索攻略')}</Link></section>;
 if (!actorId || !validAccount) return <section className="k-page"><h1>{t('Your creator studio', '你的創作工作室')}</h1><p>{t('Sign in to continue your creator account, or create one with your email.','登入以繼續你的創作者帳戶，或以電郵建立新帳戶。')}</p><div className="k-actions"><Link className="k-btn primary" href={`/${locale}/sign-in?next=${encodeURIComponent(returnPath)}`}>{t('Sign in to continue', '登入後繼續')}</Link><Link className="k-btn" href={`/${locale}/sign-up?${new URLSearchParams({next:returnPath})}`}>{t('Create a creator account', '建立創作者帳戶')}</Link></div></section>;
 if (error) return <section className="k-page"><h1>{t('Your creator studio', '你的創作工作室')}</h1><WorkspaceServiceState locale={locale} code={error} retryState="read" returnPath={returnPath} onRetry={()=>setReadVersion(value=>value+1)}/></section>;
 // Keep the shelf at the same keyed position as the surrounding panels load.
 const shelf = shelfRoute && !guideError && <Fragment key="starter-shelf">{starterShelf}</Fragment>;
 if (!progress) return <><p className="k-page" role="status">{t('Loading your studio…', '正在載入工作室…')}</p>
  {readVersion === 0 && shelf}</>;
 if (progress.step !== 'done') return <CreatorOnboarding actorId={actorId} progress={progress} onDone={markProfileConfirmed}/>;
 const editor = path === 'studio/guides/new' || path === 'studio/adventures/new' || path.endsWith('/edit');
 const unpublished = progress.profilePublished === false;
 const showConfirm = unpublished && confirmOpen;
  return editor ? <CreatorEditor key={actorId+':'+path} path={path} starterQuery={starter} starterCoverage={starterCoverage} actorId={actorId} profilePublished={progress.profilePublished}/> : <>{path==='studio'&&<CreatorCollaborationTasks actorId={actorId} enabled={enabled} onDenied={code=>{setProgress(null);setError(code);if(code==='AUTH_REQUIRED')setValidAccount(false);}}/>}{unpublished&&<p role="status">{t('This account can author guides. No published creator profile is on file. Drafts stay private until you publish a version.','此帳戶可以創作攻略。尚未有已發布的創作者檔案。草稿在你發布版本前保持私人。')}</p>}{unpublished&&(showConfirm?<button type="button" className="k-btn" onClick={()=>setConfirmOpen(false)}>{t('Back to guides','返回攻略')}</button>:<button type="button" className="k-btn" onClick={()=>setConfirmOpen(true)}>{t('Review and publish creator profile','核對並發布創作者檔案')}</button>)}<CreatorOnboarding actorId={actorId} progress={progress} onDone={markProfileConfirmed} open={showConfirm}/><CreatorWalkRoutes actorId={actorId} enabled={enabled}/>
   <CreatorGuides hidden={showConfirm} message={guideError} setMessage={setGuideError} profilePublished={!unpublished} avatarUrl={progress.avatarUrl ?? null} displayName={progress.displayName ?? ''}/>
   {!showConfirm && shelf}
   {path==='studio'&&!showConfirm&&<><CreatorBookingInbox/><CreatorPerformance/></>}</>;
}

function CreatorOnboarding({ actorId, progress, onDone, open = true }: { actorId: string; progress: CreatorProgress; onDone: (published: boolean, identity: { displayName: string; handle: string }, savedProfile: Profile) => void; open?: boolean }) {
 const { t, locale } = useApp();
 const publishing = progress.step === 'done';
 const [profile, setProfile] = useState<Profile>(cleanProfile(progress.profile ?? emptyProfile()));
 const [displayName, setDisplayName] = useState(progress.displayName ?? '');
 const [handle, setHandle] = useState(progress.handle ?? '');
 const [handles, setHandles] = useState(Object.fromEntries((progress.handles ?? []).map(h => [h.platform, h.handle])));
 const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
 const [savedAt, setSavedAt] = useState<string | null>(null);
 const intents = useRef<Record<string, { key: string; requestId: string }>>({});
 const edited = useRef(false), suggestionKey = useRef(JSON.stringify(progress.profile));
 useEffect(() => {
  if (progress.profileReady) return;
  const draft = readProfileDraft(typeof window === 'undefined' ? null : window.localStorage, actorId);
  if (!draft) return;
  edited.current = true; suggestionKey.current = JSON.stringify(draft.profile);
  setProfile(draft.profile); setSavedAt(draft.savedAt);
 }, [actorId, progress.profileReady]);
 useEffect(() => { const key = JSON.stringify(progress.profile); if (!edited.current && !busy && key !== suggestionKey.current) { setProfile(cleanProfile(progress.profile)); suggestionKey.current = key; } }, [progress.profile, busy]);
 const identity = checkIdentity(displayName, handle), tooLarge = !profileWithinLimits(profile), valid = identity.ok && !tooLarge;
 const bytes = profileByteLength(profile);
 function requestId(kind: string, key: string) {
  const current = intents.current[kind];
  if (current?.key !== key) intents.current[kind] = { key, requestId: crypto.randomUUID() };
  return intents.current[kind].requestId;
 }
 function clearIntent(kind: string) { delete intents.current[kind]; }
 function failure(code: string) {
  if (code === 'CONFLICT') return t('That handle is unavailable, or this profile is already published. Refresh and review the saved values.', '此網址代號不可用，或檔案已發布。請重新整理並核對已儲存內容。');
  if (code === 'FORBIDDEN') return t('This account cannot change a creator profile.', '此帳戶目前不能變更創作者檔案。');
  if (code === 'AUTH_REQUIRED') return t('Your session ended. Sign in again; your input stays in this form.', '登入已逾時，請重新登入；輸入仍保留在本表單。');
  return t('The profile was not saved. Your input is kept; retry.', '檔案尚未儲存，輸入已保留，請重試。');
 }
 async function save(announce = true) {
  if (!valid || busy || !identity.ok) return false;
  setBusy(true); setMessage('');
  const input = { displayName: identity.displayName, handle: identity.handle, profile: cleanProfile(profile) };
  const r = await creators.saveProfile(input, requestId('save', JSON.stringify(input)));
  setBusy(false);
  if (!r.ok) { if (!r.retryable) clearIntent('save'); setMessage(failure(r.code)); return false; }
  clearIntent('save'); setSavedAt(r.data.savedAt); setDisplayName(r.data.displayName); setHandle(r.data.handle);
  edited.current = false; suggestionKey.current = JSON.stringify(r.data.profile);
  try { writeProfileDraft(window.localStorage, actorId, r.data.profile); } catch { /* the server copy is authoritative */ }
  if (announce) setMessage(t('Profile saved. It is not public until you publish it.', '檔案已儲存。在你發布前不會公開。'));
  return true;
 }
 async function finish() {
  if (!valid || busy) return;
  if (!(await save(false))) return;
  setBusy(true);
  const r = await creators.completeSetup(requestId('complete', 'complete'));
  setBusy(false);
  if (!r.ok) { if (!r.retryable) clearIntent('complete'); setMessage(failure(r.code)); return; }
  clearIntent('complete'); clearProfileDraft(window.localStorage, actorId);
  if (identity.ok) onDone(false, { displayName: identity.displayName, handle: identity.handle }, cleanProfile(profile));
 }
 async function publish() {
  if (!confirmed || !valid || busy || !identity.ok) return;
  setBusy(true); setMessage('');
  const input = { displayName: identity.displayName, handle: identity.handle, profile: cleanProfile(profile) };
  const r = await creators.publishProfile(input, requestId('publish', JSON.stringify(input)));
  setBusy(false);
  if (!r.ok) { if (!r.retryable) clearIntent('publish'); setMessage(failure(r.code)); return; }
  clearIntent('publish'); clearProfileDraft(window.localStorage, actorId);
  onDone(true, { displayName: identity.displayName, handle: identity.handle }, cleanProfile(profile));
 }
 async function saveHandles() {
  setBusy(true); const r = await creators.handles(PLATFORMS.filter(p => handles[p]?.trim()).map(platform => ({ platform, handle: handles[platform] })));
  setBusy(false); setMessage(r.ok ? t('Social handles saved.', '社交帳號已保存。') : t('Could not save handles. Check their format and retry.', '未能保存帳號，請檢查格式並重試。'));
 }
 if (!open) return null;
 const preview = [[t('Display name', '顯示名稱'), identity.ok ? identity.displayName : displayName.trim()], [t('Public address', '公開網址'), identity.ok ? `/c/${identity.handle}` : ''], [t('Bio', '個人介紹'), profile.bio], [t('Interests', '興趣'), profile.niches.join(', ')], [t('Content themes', '創作主題'), profile.content_pillars.join(', ')], [t('Tone', '風格'), profile.tone.join(', ')], [t('Languages', '語言'), profile.languages.join(', ')]] as const;
 const savedLabel = savedAt ? new Intl.DateTimeFormat(locale === 'zh-HK' ? 'zh-HK' : 'en', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(savedAt)) : '';
 return <section className="k-page os-editor"><p className="k-eyebrow">{publishing ? t('PUBLISH PROFILE', '發布檔案') : t('CREATOR ACCOUNT', '創作者帳戶')}</p><h1>{publishing ? t('Review and publish your profile.', '核對並發布你的檔案。') : t('Set up your creator profile.', '設定你的創作者檔案。')}</h1>
  <p>{publishing ? t('Your account is active. Publishing puts the reviewed fields on your public creator page; guide drafts stay private.', '你的帳戶已啟用。發布後，已核對的欄位會顯示在你的公開創作者頁；攻略草稿保持私人。') : t('Save your public name and handle, then finish setup. Your profile stays private until you publish it.', '儲存公開名稱及網址代號後完成設定。在你發布前，檔案保持私人。')}</p>
  {progress.jobStatus && <p role="status">{t(`Analysis status: ${progress.jobStatus}.`, `分析狀態：${progress.jobStatus}。`)}</p>}
  <fieldset disabled={busy}><legend>{t('Public identity', '公開身份')}</legend>
   <label>{t('Display name', '顯示名稱')}<input aria-label={t('Display name', '顯示名稱')} value={displayName} maxLength={80} onChange={e => setDisplayName(e.target.value)}/></label>
   {!identity.ok && identity.field === 'displayName' && displayName.trim() && <p role="alert">{identityMessage(identity.issue, locale)}</p>}
   <label>{t('Public handle', '網址代號')}<input aria-label={t('Public handle', '網址代號')} value={handle} maxLength={30} onChange={e => setHandle(e.target.value)} onBlur={() => setHandle(normalizeHandle(handle))}/></label>
   {!identity.ok && identity.field === 'handle' && handle.trim() && <p role="alert">{identityMessage(identity.issue, locale)}</p>}
   <p>{t('3–30 lowercase letters, numbers or hyphens. Your public page uses /c/{handle}.', '3–30 個小寫英文字母、數字或連字號。公開頁面使用 /c/{handle}。')}</p>
  </fieldset>
  <CreatorAvatar initialUrl={progress.avatarUrl ?? null} displayName={displayName}/>
  <fieldset disabled={busy}><legend>{t('Social handles (optional)', '社交帳號（選填）')}</legend>{PLATFORMS.map(p => <label key={p}>{p}<input value={handles[p] ?? ''} maxLength={200} onChange={e => setHandles({ ...handles, [p]: e.target.value })}/></label>)}<button className="k-btn" type="button" onClick={saveHandles}>{t('Save handles', '保存帳號')}</button></fieldset>
  <fieldset disabled={busy}><legend>{t('Profile fields', '檔案欄位')}</legend><label>{t('Bio', '個人介紹')}<textarea aria-label={t('Bio', '個人介紹')} value={profile.bio} maxLength={4000} onChange={e => { edited.current = true; setProfile({ ...profile, bio: e.target.value }); }}/></label>
   {(['niches', 'content_pillars', 'tone', 'languages'] as const).map(key => <label key={key}>{({ niches: t('Interests (comma separated)', '興趣（以逗號分隔）'), content_pillars: t('Content themes (comma separated)', '創作主題（以逗號分隔）'), tone: t('Tone (comma separated)', '風格（以逗號分隔）'), languages: t('Languages (comma separated)', '語言（以逗號分隔）') })[key]}<input maxLength={2000} value={profile[key].join(', ')} onChange={e => { edited.current = true; setProfile({ ...profile, [key]: e.target.value.split(',').map(s => s.trim()).filter(Boolean) }); }}/></label>)}
  </fieldset>
  <section className="k-card" aria-labelledby="creator-public-preview"><h2 id="creator-public-preview">{t('Public preview', '公開預覽')}</h2><p>{publishing ? t('These fields become public when you publish.', '發布後，以下欄位會公開。') : t('These fields stay private until you publish.', '在你發布前，以下欄位保持私人。')}</p><dl>{preview.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || t('Not added yet', '尚未填寫')}</dd></div>)}</dl></section>
  {tooLarge && <p role="alert">{t(`This profile is ${bytes} bytes; the limit is 16384 bytes. Shorten the text before saving.`, `此檔案為 ${bytes} 位元組，上限為 16384 位元組。請縮短內容後再儲存。`)}</p>}
  {publishing && <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>{t('I have reviewed this profile and confirm publication.', '我已核對此檔案並確認發布。')}</label>}
  <div className="k-actions"><button className="k-btn" type="button" disabled={busy || !valid} onClick={() => void save()}>{t('Save for later', '儲存草稿')}</button>{publishing
   ? <button className="k-btn primary" disabled={busy || !valid || !confirmed} type="button" onClick={publish}>{t('Publish profile', '發布檔案')}</button>
   : <button className="k-btn primary" disabled={busy || !valid} type="button" onClick={finish}>{t('Finish setup', '完成設定')}</button>}</div><p role="status">{message || (savedLabel ? `${t('Saved', '已儲存')}: ${savedLabel}` : '')}</p>
 </section>;
}

function CreatorGuides({ hidden = false, profilePublished, avatarUrl, displayName, message, setMessage }: {
 hidden?: boolean; profilePublished: boolean; avatarUrl: string | null; displayName: string;
 message: string; setMessage: (message: string) => void;
}) {
 const { t, href, locale } = useApp(), [items, setItems] = useState<GuideDraft[]>([]), [cursor, setCursor] = useState<string | null>(null), [loaded, setLoaded] = useState(false);
 async function load(after?: string) { const r = await creators.list(after); if (r.ok) { setItems(previous => after ? [...previous, ...r.data.items] : r.data.items); setCursor(r.data.nextCursor); setLoaded(true); setMessage(''); } else setMessage(t('Your guides could not be loaded. Retry.', '未能載入你的攻略，請重試。')); }
 useEffect(() => { let active = true; creators.list().then(r => { if (!active) return; if (r.ok) { setItems(r.data.items); setCursor(r.data.nextCursor); setLoaded(true); } else setMessage(t('Your guides could not be loaded. Retry.', '未能載入你的攻略，請重試。')); }); return () => { active = false; }; }, []);
 if (hidden) return null;
 return <section className="k-page"><p className="k-eyebrow">{t('CREATOR ACCOUNT READY', '創作者帳戶已就緒')}</p><div className="k-section-title"><h1>{t('Your authored guides', '你的創作攻略')}</h1><Link className="k-btn primary" href={href('studio/guides/new')}>{t('Create guide', '建立攻略')}</Link></div><p>{profilePublished ? t('Your public creator profile is published. Guide drafts stay private until you publish a version.', '你的公開創作者檔案已發布。攻略草稿在你發布版本前保持私人。') : t('Your account can author guides. No public creator profile is published yet; guide drafts stay private.', '你的帳戶可以創作攻略。公開創作者檔案尚未發布；攻略草稿保持私人。')}</p><CreatorAvatar initialUrl={avatarUrl} displayName={displayName}/>
  {!loaded && !message && <p role="status">{t('Loading guides…', '正在載入攻略…')}</p>}{loaded && !items.length && <p>{t('Start with your first authored route.', '由你的第一份創作路線開始。')}</p>}
  <div className="k-card-grid">{items.map(d => {
   const state = d.status === 'published'
    ? d.publishedVersion === 0 ? t('Published summary', '已發布摘要') : d.hasNewerDraftEdits ? t(`Published version ${d.publishedVersion} · newer draft edits`, `已發布第 ${d.publishedVersion} 版 · 有較新草稿修改`) : t(`Published version ${d.publishedVersion}`, `已發布第 ${d.publishedVersion} 版`)
    : d.publishedVersion > 0 ? t(`Unpublished · version ${d.publishedVersion} history`, `已下架 · 第 ${d.publishedVersion} 版紀錄`) : t('Private draft', '私人草稿');
   const updated = d.updatedAt && Number.isFinite(Date.parse(d.updatedAt))
    ? new Intl.DateTimeFormat(locale === 'zh-HK' ? 'zh-HK' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(d.updatedAt)) : '';
   return <article className="os-guide" key={d.id}><div className="os-guide-body"><h2>{d.payload.title || t('Untitled guide', '未命名攻略')}</h2><p>{d.payload.summary}</p><span>{state}</span>{updated && <span>{t('Last updated', '最後更新')} · {updated}</span>}<Link className="k-btn" href={href('studio/guides/' + d.id + '/edit')}>{t('Edit guide', '編輯攻略')}</Link></div></article>;
  })}</div>
  {cursor && <button className="k-btn" onClick={() => load(cursor)}>{t('Load more', '載入更多')}</button>}{message && <><p role="alert">{message}</p><button className="k-btn" onClick={() => load()}>{t('Retry', '重試')}</button></>}
 </section>;
}

function WalkDraftPreview({ draft, stopKeys }: { draft: DraftPayload; stopKeys: string[] }) {
  const { t } = useApp();
  const day = draft.content.days[0];
  return <section className="os-destination-walk os-walk-draft" aria-label={t('Guide preview', '攻略預覽')}>
    <article className="os-walk-sheet">
      <header>
        <p>{t('Private walk preview', '私人步行路線預覽')}{draft.city && ` · ${draft.city}`}</p>
        <h2>{draft.title || t('Untitled walk', '未命名步行路線')}</h2>
        {draft.summary && <p>{draft.summary}</p>}
      </header>
      {day.title && <h3 className="os-walk-day">{day.title}</h3>}
      <ol>{day.stops.map((stop, index) => <li key={stopKeys[index]}>
        <h4>{stop.title || t(`Stop ${index + 1}`, `第 ${index + 1} 站`)}</h4>
        <p>{stop.description || t('Add directions to this stop.', '填寫前往這一站的步行提示。')}</p>
        {stop.startMinuteOfDay !== null && <p>{t('Start', '開始')} {formatTimeOfDay(stop.startMinuteOfDay)}</p>}
        {stop.durationMinutes !== null && <p>{t('Minutes', '分鐘')} {stop.durationMinutes}</p>}
        {stop.placeId && <WorldStopSummary id={stop.placeId}/>}
      </li>)}</ol>
    </article>
  </section>;
}

function SavedGuideCompletion(props: GuideCompletionProps) {
  const {t} = useApp();
  const [Panel, setPanel] = useState<typeof import('./GuideCompletion').GuideCompletion>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed) return;
    let active = true;
    void import('./GuideCompletion').then(module => {
      if (active) setPanel(() => module.GuideCompletion);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [failed]);
  if (Panel) return <Panel {...props}/>;
  return <>{props.requirements}{failed && <>
    {props.verification}
    <p role="alert">{t('Could not load private preparation.', '未能載入私人準備工作。')}</p>
    <button type="button" className="k-btn" onClick={() => setFailed(false)}>{t('Retry', '重試')}</button>
  </>}</>;
}

function identifyDraftStops(payload: DraftPayload, hints: GuideDraft['walkStopIds']): DraftPayload {
 return {...payload, content: {days: payload.content.days.map((day, i) => ({...day, stops: day.stops.map((stop, j) =>
  stop.walkStopId ? stop : {...stop, walkStopId: hints?.[`${i}:${j}`] ?? crypto.randomUUID()})}))}};
}

type EditorState={payload:DraftPayload;keys:{day:string;stops:string[]}[]};
function editorState(payload:DraftPayload,key:(day:number,stop?:number)=>string):EditorState{return{payload,keys:payload.content.days.map((d,i)=>({day:key(i),stops:d.stops.map((_,j)=>key(i,j))}))};}
function CreatorEditor({ path, actorId=null, profilePublished=true, starterQuery, starterCoverage }: { path: string; actorId?: string|null; profilePublished?: boolean; starterQuery?: string; starterCoverage?: readonly StarterCoverageRoute[] }) {
 const { t, href, locale } = useApp();
 const isNew = path.endsWith('/new');
 const editorId=useId();
 const [id, setId] = useState<string | null>(isNew ? null : path.split('/')[2]);
 const [editor,setEditor]=useState(()=>editorState(emptyDraft(),(d,s)=>`${editorId}-${d}-${s??'day'}`));const payload=editor.payload;
 const [confirmedDraft, setConfirmedDraft] = useState<Pick<GuideDraft, 'id' | 'payload'> | null>(null);
 const [attestationRefresh, setAttestationRefresh] = useState(0);
 const [privateDirty, setPrivateDirty] = useState(false);
 const currentEditor=useRef(editor),editRevision=useRef(0),[undo,setUndo]=useState<{editor:EditorState;focusKey:string;placeChange?:boolean}|null>(null);
 type EditorAction = 'save' | 'publish' | 'withdraw' | 'unpublish' | 'discard';
 type EditorIntent = Omit<StudioGuideIntent, 'action'> & { action: EditorAction; editRevision: number };
 const [revision, setRevision] = useState(0), [version, setVersion] = useState(0), [guideStatus, setGuideStatus] = useState<'draft' | 'published'>('draft'), [loaded, setLoaded] = useState(isNew), [busy, setBusy] = useState(false), [pending, setPending] = useState(false), [conflict, setConflict] = useState(false), [preview, setPreview] = useState(false), [message, setMessage] = useState(''), [discarded, setDiscarded] = useState(false);
 const [actionError, setActionError] = useState<{ action: 'save' | 'publish' | 'withdraw' | 'unpublish' | 'discard'; message: string } | null>(null);
 const [saveRejected,setSaveRejected]=useState(false);
 const [destinations,setDestinations]=useState<DestinationOption[]>([]);
 const [walkSupport,setWalkSupport]=useState<WalkSupport|null>(null);
 const [discardAllowed,setDiscardAllowed]=useState(false);
 const [localCopy,setLocalCopy]=useState<GuideRecovery|null>(null);
 const [suggestion, setSuggestion] = useState<string | null>(null);
 const [freshGuide, setFreshGuide] = useState(false);
 const [starterRead, setStarterRead] = useState<{query: string; result: Awaited<ReturnType<typeof creators.starter>>; changed?: boolean} | null>(null);
 const [starterRetry, setStarterRetry] = useState(0);
 const [checkingStarter, setCheckingStarter] = useState(false);
 const starterAttempt = useRef<symbol | null>(null);
 const recoveryTarget = isNew ? 'new' : path.split('/')[2];
 function clearLocalCopy() {
  if (!actorId) return;
  try { forgetGuide(window.sessionStorage, actorId, recoveryTarget); } catch { /* Storage can be disabled. */ }
 }
 const [studio,setStudio]=useState<StudioGuideBinding|null>(null),[confirmation,setConfirmation]=useState<{action:'save'|'publish'|'unpublish'|'discard';payload:string}|null>(null),[confirmed,setConfirmed]=useState(false),[recovering,setRecovering]=useState(false);
 const saved = useRef(JSON.stringify(editor.payload)), head = useRef(0), busyRef = useRef(false), lifetime = useRef(0);
 const intent = useRef<EditorIntent | null>(null);
 useEffect(() => {
  lifetime.current++;
  if (intent.current) {
   busyRef.current = false; setBusy(false); setPending(true);
   setMessage(t('The action was not confirmed. Your input is kept; retry the same action.', '操作尚未確認，輸入已保留，請重試同一操作。'));
  }
  return () => { lifetime.current++; };
 }, []);
 function accept(d: GuideDraft, replace = true, unchangedDestination?: string) {
  setConfirmedDraft({id: d.id, payload: d.payload});
  setStudio(d.studio ?? null);
  if (d.walkSupport) setWalkSupport(d.walkSupport);
  setDiscardAllowed(d.canDiscard === true && d.status === 'draft' && d.publishedVersion === 0);
  // Reads and saves return the walk intent beside the authored content. Publishing
  // and unpublishing do not change it or include it in their draft receipts.
  const destinationSlug = d.destinationSlug === undefined
   ? d.payload.destinationSlug ?? unchangedDestination
   : d.destinationSlug;
  const payload = identifyDraftStops({
   ...d.payload, title: d.payload.title ?? d.title, city: d.payload.city ?? d.city, summary: d.payload.summary ?? d.summary,
   destinationSlug: destinationSlug ?? undefined, content: d.payload.content ?? emptyDraft().content,
  }, d.walkStopIds);
  saved.current = JSON.stringify(payload);
  head.current = d.revision;
  if (replace) {
   const next = editorState(payload, () => crypto.randomUUID());
   currentEditor.current = next;
   setEditor(next);
   setUndo(null);
  }
  setRevision(d.revision); setVersion(d.publishedVersion); setGuideStatus(d.status);
  setLoaded(true); setConflict(d.sourceChanged);
  return payload;
 }
 function acceptAck(d: GuideDraft, commandEdit: number, unchangedDestination?: string) {
  const latest = editRevision.current === commandEdit;
  const payload = accept(d, false, unchangedDestination);
  if (latest) {
   const next = { ...currentEditor.current, payload };
   currentEditor.current = next;
   setEditor(next);
  }
  return latest;
 }
 useEffect(() => {
  let active = true;
  let copy: GuideRecovery | null = null;
  try { if (actorId) copy = readGuideRecovery(window.sessionStorage, actorId, recoveryTarget); } catch { /* Private mode. */ }
  const guideId = isNew ? copy?.guideId ?? crypto.randomUUID() : recoveryTarget;
  setId(guideId);
  if (isNew && !copy) {
   if (actorId && path === 'studio/guides/new' && !editRevision.current) setFreshGuide(true);
   if (actorId && path === 'studio/guides/new' && window.location?.search && !editRevision.current)
    setSuggestion(suggestedPlace(window.location.search));
   const probe = creators.walkSupport?.(actorId ?? undefined);
   if (probe) void probe.then(r => { if (active) setWalkSupport(previous => previous ?? (r.ok ? r.data.walkSupport : 'unavailable')); });
   return () => { active = false; };
  }
  setLoaded(false);
  void creators.get(guideId, actorId ?? undefined).then(r => {
   if (!active) return;
   if (r.ok) {
    accept(r.data);
    if (copy && !r.data.studio && !sameAuthoredDraft(copy.payload, r.data)) setLocalCopy(copy);
    else if (copy) {
     clearLocalCopy();
     if (isNew && r.data.revision > 0)
      window.history.replaceState(window.history.state, '', href('studio/guides/' + guideId + '/edit'));
    }
   } else if (copy && isNew && copy.revision === 0 && r.code === 'NOT_FOUND') {
    // A first save can be interrupted before a server row exists.
    setLocalCopy(copy);
    setLoaded(true);
    void creators.walkSupport?.(actorId ?? undefined).then(result => {
     if (active) setWalkSupport(result.ok ? result.data.walkSupport : 'unavailable');
    });
   } else {
    setMessage(r.code === 'NOT_FOUND' ? t('Guide not found.', '找不到攻略。') : t('Could not load the draft. Refresh to retry.', '未能載入草稿，請重新整理。'));
   }
  });
  return () => { active = false; };
 }, [path, isNew, actorId]);
 // Recovery owns the editor whenever there is a local copy. Never remount
 // the form or replace its contents in response to a query change or a read.
 const starterSearch = freshGuide && !revision && !busy && !pending && !conflict ? starterQuery : undefined;
 const starter = starterRead?.query === starterSearch ? starterRead?.result : undefined;
 useEffect(() => {
  if (!starterSearch || !actorId) return;
  let active = true;
  setCheckingStarter(false);
  setStarterRead(null);
  void creators.starter(starterSearch, actorId).then(result => {
   if (active && !editRevision.current) setStarterRead({query: starterSearch, result});
  });
  return () => { active = false; starterAttempt.current = null; };
 }, [actorId, starterSearch, starterRetry, path, locale]);
 // Only preserve an unsynced manual form on a page exit or account change.
 // Choosing "Discard unsaved edits" in the in-app leave guard never creates a copy.
 useEffect(() => {
  if (!actorId || !id || !loaded || studio || discarded || localCopy) return;
  function preserve() {
   if (starterAttempt.current) {
    starterAttempt.current = null;
    setCheckingStarter(false);
   }
   const payload = currentEditor.current.payload;
   const command = intent.current;
   if (JSON.stringify(payload) === saved.current && command?.action !== 'save') return;
   const target = isNew && window.location?.pathname?.endsWith('/edit') ? id! : recoveryTarget;
   try {
    rememberGuide(window.sessionStorage, actorId!, target, {
     guideId: id!, revision: head.current, payload,
     ...(command?.action === 'save' ? {pendingSave: {requestId: command.requestId, payload: command.payload}} : {}),
    });
   } catch { /* The unload warning still protects a browser with storage disabled. */ }
  }
  const unsubscribe = subscribeAccountInvalidation?.(next => { if (next !== actorId) preserve(); });
  window.addEventListener('pagehide', preserve);
  return () => { unsubscribe?.(); window.removeEventListener('pagehide', preserve); };
 }, [actorId, id, loaded, studio, discarded, localCopy, isNew, recoveryTarget]);
 function resolveLocalCopy(restore: boolean) {
  if (!localCopy) return;
  if (restore) {
   const next = editorState(localCopy.payload, () => crypto.randomUUID());
   currentEditor.current = next;
   editRevision.current++;
   setEditor(next);
   setSaveRejected(true);
   if (localCopy.revision !== head.current) {
    setConflict(true);
   } else if (localCopy.pendingSave) {
    const { requestId, payload } = localCopy.pendingSave;
    const latest = JSON.stringify(payload) === JSON.stringify(localCopy.payload);
    intent.current = {action:'save',requestId,preparationId:crypto.randomUUID(),revision:head.current,payload,
     editRevision: latest ? editRevision.current : editRevision.current - 1};
    setPending(true);
   }
   setMessage(t('Local edits restored. Review before saving.', '已恢復本機修改，請核對後再保存。'));
  } else if (isNew && head.current === 0) {
   setId(crypto.randomUUID());
  } else if (isNew) {
   canonicalizeSavedGuide();
  }
  clearLocalCopy();
  setLocalCopy(null);
 }
  useEffect(() => {
   if (walkSupport !== 'available') return;
   // Loading the options must never clear an existing selection.
   let active = true;
   const loading = creators.destinations?.();
   if (loading) void loading.then(r => { if (active && r.ok) setDestinations(r.data.destinations); }).catch(() => {});
   return () => { active = false; };
  }, [walkSupport]);
  useEffect(()=>{if(!studio||!actorId||!id)return;let active=true;void import('../../lib/studio/guide-editor').then(module=>{if(active&&module.pendingStudioGuide(actorId,id)){setRecovering(true);setPending(true);setMessage(t('An earlier action needs an outcome check.','上次操作需要核對結果。'));}});return()=>{active=false;};},[studio?.artifactId,actorId,id]);
  async function run(action: EditorAction, reviewedCurrentVersion = false, studioConfirmed=false):Promise<boolean> {
   if (!id || localCopy || busyRef.current || (conflict && !reviewedCurrentVersion)) return false;
   if (action === 'discard' && (!discardAllowed || guideStatus !== 'draft' || version !== 0 || head.current < 1)) return false;
   const retry = intent.current !== null;
   // A queued click can run just after autosave was acknowledged. Do not
   // mint a new request for the identical saved version. Preserve retries,
   // first saves, conflict resolution and Studio preparation semantics.
   const needsStopIds = walkSupport === 'available' &&
    confirmedDraft?.payload.content?.days.some(day => day.stops.some(stop => !stop.walkStopId));
   if (action === 'save' && !studio && !retry && !reviewedCurrentVersion && !conflict && !needsStopIds &&
       walkSupport !== 'unavailable' && !saveRejected && head.current > 0 &&
       saved.current === JSON.stringify(currentEditor.current.payload)) {
    setMessage(t('Draft saved.', '草稿已保存。'));
    canonicalizeSavedGuide();
    return true;
   }
   if(studio&&(action==='save'||action==='publish')&&(!actorId||(!intent.current&&!studioConfirmed)))return false;
   const command = intent.current ?? { action, requestId: crypto.randomUUID(), preparationId:crypto.randomUUID(), revision: head.current, payload:JSON.parse(JSON.stringify(currentEditor.current.payload)) as DraftPayload,editRevision:editRevision.current };
   const startedLifetime = lifetime.current;
   intent.current = command; busyRef.current = true; setBusy(true);
   setSaveRejected(false);
   // Studio compares the handoff payload exactly and retains its preparation on retry.
   const studioCommand = studio && actorId && (command.action === 'save' || command.action === 'publish')
     ? command as StudioGuideIntent : null;
   if (studioCommand) {
    delete studioCommand.payload.destinationSlug;
    // Studio authenticates the entire preparation before the SQL validator runs.
    if (walkSupport === 'legacy') studioCommand.payload = withoutEditorIds(studioCommand.payload);
   }
   let r;
   if (studioCommand && actorId) {
     r = await import('../../lib/studio/guide-editor')
       .then(module => module.runStudioGuideAction(actorId, id, studioCommand))
       .catch(() => ({ok:false as const, code:'UNAVAILABLE' as const, retryable:true}));
   } else if (command.action === 'save') {
     r = await creators.save(id, command.revision, command.requestId, command.payload, actorId ?? undefined);
   } else if (command.action === 'publish') {
     r = await creators.publish(id, command.revision, command.requestId, actorId ?? undefined, version);
   } else if (command.action === 'unpublish') {
     r = await creators.unpublish(id, command.revision, command.requestId, actorId ?? undefined);
   } else if (command.action === 'discard') {
     r = await creators.discard(id, command.revision, command.requestId, actorId ?? undefined);
   } else {
     r = await creators.withdraw(id, actorId ?? undefined);
   }
   if (lifetime.current !== startedLifetime) return false;
  busyRef.current = false; setBusy(false);
  if (!r.ok) {
    if(studio&&['AUTH_REQUIRED','FORBIDDEN','RESTRICTED'].includes(r.code)){setLoaded(false);const blank=editorState(emptyDraft(),()=>crypto.randomUUID());currentEditor.current=blank;setEditor(blank);setPreview(false);setConfirmation(null);setUndo(null);setMessage(t('Account or source access changed. Reload and select permitted sources.','帳戶或來源權限已改變，請重新載入並選擇有權使用的資料。'));intent.current=null;setPending(false);return false;}
   if (!studio && r.code === 'CONFLICT' && 'requestId' in r && r.requestId === command.requestId) {
    const details = r as { verifiedPublication?: {draft: GuideDraft}; savedDraft?: GuideDraft };
    const visible = details.verifiedPublication?.draft;
    if (command.action === 'publish' && retry && visible?.id === id && visible.status === 'published' &&
        visible.revision === command.revision + 1 && visible.publishedVersion === version + 1 &&
        sameAuthoredDraft(command.payload, visible, true)) {
     intent.current = null; setPending(false); setConfirmation(null); setConfirmed(false); setActionError(null);
     acceptAck(visible, command.editRevision, command.payload.destinationSlug);
     setMessage(t('The reviewed version is published. The original request could not be confirmed.', '已核對這個版本已發布，原來的請求未能確認。'));
     return false;
    }
    const committed = details.savedDraft;
    if (command.action === 'save' && committed?.id === id && committed.revision === command.revision + 1 &&
        sameAuthoredDraft(command.payload, committed, true)) {
     intent.current = null; setPending(false); setSaveRejected(true); accept(committed, false);
     setMessage('');
     setActionError({action:'save',message:t('The guide was saved, but the destination was not confirmed. Review your selection and save again.', '攻略已保存，但目的地尚未確認。請核對選擇並再次保存。')});
     return false;
    }
   }
   setPending(r.retryable); setConflict(r.code === 'CONFLICT'); if (!r.retryable) intent.current = null;
   if(command.action==='save'&&!r.retryable)setSaveRejected(true);
   setMessage('');
   setActionError({ action: command.action, message: 'reason' in r && r.reason === 'walk_unsupported' ? t('This editor cannot save walk destinations or field directions here. Your input is kept.', '此處未能保存步行目的地或實地指引，已保留輸入。') : r.code === 'PILOT_REVIEW_REQUIRED' ? t('This draft needs pilot review before publication. Your draft is kept.', '這份草稿須通過試點審核才能發布，草稿已保留。') : r.code === 'ATTESTATION_REQUIRED' ? t('Record a rights attestation for this saved draft before publishing.', '發布前請為此已保存草稿記錄作者權利聲明。') : r.code === 'SOURCE_REQUIRED' ? t('Licensed content needs at least one source before publishing.', '授權內容發布前須至少有一個來源。') : r.code === 'CONFLICT' ? command.action==='discard' ? t('This draft cannot be discarded because it has published history or is in use.', '此草稿已有發布紀錄或正被使用，未能刪除。') : t('Another version was saved. Review the saved draft before retrying.', '已有另一版本保存，請核對已保存草稿後再試。') : r.code === 'INVALID' ? command.action==='publish'?t('Complete the authored route before publication. Your input is kept.', '發布前請完成創作路線，輸入已保留。'):t('The draft was not saved. Check the supported fields or retry; keep this tab open.','草稿未能保存，請檢查支援欄位或重試，並保持此頁開啟。') : t('The action was not confirmed. Your input is kept; retry the same action.', '操作尚未確認，輸入已保留，請重試同一操作。') }); return false;
  }
  intent.current = null; setPending(false);setConfirmation(null);setConfirmed(false);
  setActionError(previous => previous?.action === command.action ? null : previous);
  if (command.action === 'save') { const draft=r.data as GuideDraft; const latest=acceptAck(draft,command.editRevision); setMessage(latest?t('Draft saved.', '草稿已保存。'):t('Earlier edits saved; newer changes pending.','較早修改已保存，新修改仍待保存。')); if (latest) canonicalizeSavedGuide(); return latest&&!draft.sourceChanged; }
  if (command.action === 'publish') { const result = r.data as { draft: GuideDraft }; const latest=acceptAck(result.draft,command.editRevision,command.payload.destinationSlug); setMessage(latest?t('Version published. Existing traveller copies stay unchanged.', '版本已發布，既有旅人行程保留原樣。'):t('Saved version published; your newer draft edits are kept.','已保存版本已發布，較新的草稿修改仍保留。')); }
  if (command.action === 'unpublish') { const result = r.data as { draft: GuideDraft; publishedVersion: number; changed: boolean }; const latest=acceptAck(result.draft,command.editRevision,command.payload.destinationSlug); setMessage(latest ? result.changed ? t('Guide unpublished. Existing reader copies keep their private notes; versions and edit history are preserved.', '攻略已下架。既有旅人副本保留私人筆記；版本及編輯紀錄仍然保留。') : t('This guide is already private.', '此攻略已是私人狀態。') : t('Guide unpublished; newer draft edits are kept.', '攻略已下架，較新的草稿修改仍保留。')); }
   if (command.action === 'discard') { setDiscarded(true); setMessage(t('Draft discarded.', '草稿已刪除。')); }
   if (command.action === 'withdraw') setMessage(t('New adoptions withdrawn; traveller notes retained.', '已撤回新套用，旅人筆記保留。'));
  return false;
 }
 function canonicalizeSavedGuide(){
  // Every save entry point uses this live guard, including the 900ms autosave.
  // Continue editing can retry this after clearing the pending leave.
  // Only fully acknowledged input may change the URL and remount the editor.
  if(isNew&&id&&head.current>0&&!busyRef.current&&!intent.current&&!isLeavePending()&&JSON.stringify(currentEditor.current.payload)===saved.current)
   window.history.replaceState(window.history.state,'',href('studio/guides/'+id+'/edit'));
 }
 const readiness=publicationReadiness(payload),fieldPrefix='guide-'+useId();
 function issueField(issue:typeof readiness.issues[number]){return fieldPrefix+'-'+(issue.code==='stopTitle'?`stop-${issue.day}-${issue.stop}`:issue.code==='stops'?`stops-${issue.day}`:issue.code);}
 function issueLabel(issue:typeof readiness.issues[number]){
  if(issue.code==='title')return t('Add a guide title','填寫攻略名稱');
  if(issue.code==='city')return t('Add a destination','填寫目的地');
  if(issue.code==='summary')return t('Add a summary','填寫摘要');
  if(issue.code==='days')return t('Add an authored day','加入創作日期');
  const day=payload.content.days[issue.day!].offset+1;
  return issue.code==='stops'?t(`Day ${day}: add an authored stop`,`第 ${day} 日：加入創作站點`):t(`Day ${day}, stop ${issue.stop!+1}: add a name`,`第 ${day} 日，站點 ${issue.stop!+1}：填寫名稱`);
 }
 const dirty = JSON.stringify(payload) !== saved.current;
 // The delayed autosave can be cancelled by unmount. Leave only after the
 // latest edit revision is acknowledged; retrying another command is not a save.
 const isLeavePending=useUnsavedDraftGuard({kind:'creator',onContinueEditing:canonicalizeSavedGuide,scopeKey:'creator-guide:'+id,dirty:loaded&&(dirty||pending||privateDirty),busy,saveLatest:async()=>{
  if(intent.current&&intent.current.action!=='save')return false;
  if (privateDirty) {
   if (!window.confirm(t('Leaving will discard unsaved private evidence edits. Continue?', '離開將放棄未儲存的私人資料修改。繼續？'))) return false;
   if (!dirty && !pending) return true;
  }
  return run('save');
 }});
 useEffect(()=>{
  const prevent=(event:BeforeUnloadEvent)=>{if(dirty||busy||pending){event.preventDefault();event.returnValue='';}};
  window.addEventListener('beforeunload',prevent);
  return()=>window.removeEventListener('beforeunload',prevent);
 },[dirty,busy,pending]);
 const status = busy ? intent.current?.action === 'publish' ? t('Publishing version…', '正在發布版本…') : intent.current?.action === 'unpublish' ? t('Unpublishing guide…', '正在下架攻略…') : intent.current?.action === 'discard' ? t('Discarding draft…', '正在刪除草稿…') : intent.current?.action === 'withdraw' ? t('Withdrawing adoption…', '正在撤回套用…') : t('Saving draft…', '正在保存草稿…')
  : message || (dirty ? t('Draft changes pending.', '草稿修改待保存。') : revision > 0 ? t('Draft saved.', '草稿已保存。') : t('Draft not saved yet.', '草稿尚未保存。'));
 function transform(update:(previous:EditorState)=>EditorState,undoKey?:string,placeChange=false){if(pending||conflict)return;setConfirmation(null);setConfirmed(false);const previous=currentEditor.current;const next=update(previous);if(next===previous)return;
  // A structural edit would invalidate leg endpoints. Require the author to
  // remove the directions explicitly instead of silently deleting observations.
  if (previous.payload.content.days.some(day => day.fieldDirections) &&
      JSON.stringify(previous.keys) !== JSON.stringify(next.keys)) {
   setMessage(t('Remove field directions before changing the stops or days.', '請先移除實地步行指引，再更改站點或日期。'));
   return;
  }
  setFreshGuide(false);
  setUndo(undoKey?{editor:previous,focusKey:undoKey,placeChange}:null);setSaveRejected(false);editRevision.current++;currentEditor.current=next;setEditor(next);setMessage('');}
 async function startPrivateGuide() {
  if (!starter?.ok || !starterSearch || !actorId || starterAttempt.current) return;
  const eligible = () => !editRevision.current && !head.current && !busyRef.current && !intent.current && !isLeavePending() &&
   window.location.pathname === href(path) && new URLSearchParams(window.location.search).toString() === starterSearch;
  if (!eligible()) return;
  const attempt = Symbol();
  starterAttempt.current = attempt;
  setCheckingStarter(true);
  const result = await creators.starter(starterSearch, actorId);
  if (starterAttempt.current !== attempt) return;
  starterAttempt.current = null;
  setCheckingStarter(false);
  if (!eligible()) return;
  // The canonical article URL identifies the edition. Compare the entire
  // reviewed projection, including the order and identities of every stop.
  if (!result.ok || !sameValue(starter.data, result.data)) {
   setStarterRead({query: starterSearch, result, changed: result.ok});
   return;
  }
  transform(() => editorState(starterDraft(result.data), () => crypto.randomUUID()));
  setPreview(false);
  focusAfterEdit('#' + CSS.escape(fieldPrefix + '-title'));
 }
 function edit(update: (previous: DraftPayload) => DraftPayload) {transform(previous=>({...previous,payload:update(previous.payload)}));}
 function focusAfterEdit(selector:string){
  const origin=document.activeElement,startedLifetime=lifetime.current;
  requestAnimationFrame(()=>{
   if(lifetime.current!==startedLifetime)return;
   const active=document.activeElement;
   // Removed/disabled controls leave focus on body. An explicit next choice wins.
   if(active===origin||(active===document.body&&origin&&(origin.matches(':disabled')||!origin.isConnected)))document.querySelector<HTMLElement>(selector)?.focus();
  });
 }
 function focusItem(key:string){focusAfterEdit(`[data-editor-focus="${CSS.escape(key)}"]`);}
 const singleDay = payload.content.days.length === 1 ? payload.content.days[0] : null;
 function startWalk() {
  const firstNewKey = crypto.randomUUID();
  transform(previous => {
   const [day] = previous.payload.content.days;
   const extra = Array.from({length: 3 - day.stops.length}, () => emptyDraft().content.days[0].stops[0]);
   const extraKeys = extra.map((_, i) => i === 0 ? firstNewKey : crypto.randomUUID());
   return {payload: {...previous.payload, content: {days: [{...day, stops: [...day.stops, ...extra]}]}},
    keys: [{...previous.keys[0], stops: [...previous.keys[0].stops, ...extraKeys]}]};
  });
  focusItem(singleDay?.stops[0] && !singleDay.stops[0].title ? editor.keys[0].stops[0] : firstNewKey);
 }
 function reorderDay(from:number,to:number){const key=currentEditor.current.keys[from].day;transform(e=>({payload:{...e.payload,content:moveDay(e.payload.content,from,to)},keys:moved(e.keys,from,to)}));focusItem(key);}
 function reorderStop(day:number,from:number,to:number){const key=currentEditor.current.keys[day].stops[from];transform(e=>({payload:{...e.payload,content:moveStop(e.payload.content,day,from,to)},keys:e.keys.map((k,i)=>i===day?{...k,stops:moved(k.stops,from,to)}:k)}));focusItem(key);}
 useEffect(() => { if (studio || !loaded || !id || !dirty || busy || pending || conflict || saveRejected) return; const timer = setTimeout(() => { void run('save'); }, 900); return () => clearTimeout(timer); }, [payload, loaded, id, busy, pending, conflict, saveRejected, studio]);
 const manualGuide = actorId && id && !studio && !payload.content.days.some(d => d.stops.some(s => 'studioBlockId' in s)) &&
  (path === 'studio/guides/new' || path === 'studio/guides/' + id + '/edit');
 const canPick = manualGuide && !conflict && !pending && !recovering && !payload.content.days.some(d => d.fieldDirections);
 function changeStop(day: number, stop: number, patch: Partial<DraftPayload['content']['days'][number]['stops'][number]>) {
  const placeChange = 'placeId' in patch;
  if (placeChange && (!canPick || busyRef.current || confirmation)) return;
  const key = editor.keys[day].stops[stop];
  transform(previous => {
   if (previous.keys[day]?.stops[stop] !== key) return previous;
   const days = previous.payload.content.days.map((d, i) => i === day ? {
    ...d, stops: d.stops.map((s, j) => j === stop ? {...s, ...patch} : s),
   } : d);
   return {...previous, payload: {...previous.payload, content: {...previous.payload.content, days}}};
  }, placeChange ? key : undefined, placeChange);
 }
 if (localCopy) return <section className="k-page os-editor" data-testid="creator-editor">
  <h1>{t('Recover unsaved guide edits', '恢復未保存的攻略修改')}</h1>
  <p>{t('This tab has changes that were not confirmed by the server.', '此分頁有尚未獲伺服器確認的修改。')}</p>
  <h2>{t('Local edits', '本機修改')}</h2><p>{localCopy.payload.title}</p><p>{localCopy.payload.summary}</p>
  {revision > 0 && <><h2>{t('Saved draft', '已保存草稿')}</h2><p>{payload.title}</p><p>{payload.summary}</p></>}
  <div className="k-actions">
   <button className="k-btn primary" onClick={()=>resolveLocalCopy(true)}>{t('Review local edits','核對本機修改')}</button>
   <button className="k-btn" onClick={()=>resolveLocalCopy(false)}>{t('Discard local edits','放棄本機修改')}</button>
  </div>
 </section>;
 if(discarded) return <section className="k-page" data-testid="creator-editor"><h1>{t('Draft discarded', '草稿已刪除')}</h1><p>{message}</p><Link className="k-btn" href={href('studio/guides')}>{t('Back to guides', '返回攻略')}</Link></section>;
 const persisted = id && actorId && revision > 0 && confirmedDraft?.id === id.toLowerCase();
 const verification = id && <CreatorContentStatus key={revision > 0 ? 'persisted-guide' : 'new-guide'} guideId={id} publishedVersion={version}/>;
 const requirements = <>
  {readiness.issues.length?<><p>{t('Complete these fields before publishing:','發布前請完成以下欄位：')}</p><ul>{readiness.issues.map((issue,i)=><li key={i}><a href={'#'+issueField(issue)}>{issueLabel(issue)}</a></li>)}</ul></>:<p>{t('Required content is filled in. Publication will check the saved version.','必填內容已填寫；發布時會核對已保存版本。')}</p>}
  {walkSupport === 'available' && singleDay?.stops.length === 3 && singleDay.stops.some(stop => !stop.description.trim()) && <p>{t('Add walking directions at each stop to use this guide as a destination walk.', '要將攻略用作目的地步行路線，請為每一站填寫步行提示。')}</p>}
  {singleDay?.fieldDirections && !completeDirections(singleDay.fieldDirections, singleDay.stops) && !studio &&
   <a href={'#'+fieldPrefix+'-walk'}>{t('Check the meeting point, date and timing of both walking legs.', '請核對集合地點、日期及兩段步行時間。')}</a>}
  {(dirty||revision<1)&&<p>{t('Save your latest changes before publishing.','發布前請先保存最新修改。')}</p>}
 </>;
 return <section className="k-page os-editor" data-testid="creator-editor"><Link href={href('studio/guides')}>{t('Back to guides', '返回攻略')}</Link><h1>{t('Author your route', '創作你的路線')}</h1><p>{t('Write only itinerary content you have rights to publish. Summary text is never converted into stops.', '只填寫你有權公開的行程內容，摘要不會自動變成站點。')}</p>
  {loaded && starterCoverage && <StarterCoverage routes={starterCoverage} payload={payload}/>}
  {!loaded ? <p role="status">{message || t('Loading draft…', '正在載入草稿…')}</p> : <WorldStopDirectory key={locale} content={manualGuide ? payload.content : undefined}>
   {starterSearch && (!starter ? <p role="status">{t('Checking the article and places…','正在核對文章及地點…')}</p> :
    !starter.ok ? <WorkspaceServiceState locale={locale} code={starter.code} retryState="read"
     returnPath={href(path) + '?' + starterSearch} onRetry={() => {setStarterRead(null); setStarterRetry(n => n + 1);}}/> :
    <section className="k-card" aria-labelledby={fieldPrefix+'-starter'}>
     {starterRead?.changed && <p role="status">{t('This route changed. Review it again before starting.', '路線已更新，請再次核對後才開始。')}</p>}
     <h2 id={fieldPrefix+'-starter'}>{starter.data.route}</h2>
     <p>{t('Source article', '來源文章')} · <a href={starter.data.article.url} target="_blank" rel="noopener noreferrer">{starter.data.article.title}</a></p>
     <ol>{starter.data.stops.map(stop => <li key={stop.placeId}>{stop.title} · {stop.city}</li>)}</ol>
     <p>{t('The title and stops will autosave as a private draft. You can edit them and add your own notes.', '攻略名稱及站點會自動保存為私人草稿。你可以修改內容，並加入自己的筆記。')}</p>
     <div className="k-actions">
      <button type="button" className="k-btn primary" disabled={checkingStarter} onClick={startPrivateGuide}>{checkingStarter ? t('Checking route…','正在核對路線…') : t('Start private draft','建立私人草稿')}</button>
      <button type="button" className="k-btn" onClick={() => {starterAttempt.current = null; setFreshGuide(false);}}>{t('Start blank','從空白開始')}</button>
     </div>
    </section>)}
   {!studio && walkSupport === 'legacy' && <p>{t('You can save guides and stops here. Walk destinations and field directions are unavailable.', '你可在此保存攻略及站點。暫未能指定步行目的地或加入實地指引。')}</p>}
   {!studio && walkSupport === 'unavailable' && <p role="alert">{t('The walk destination could not be checked. Retry saving before leaving.', '未能核對步行目的地，離開前請重試保存。')}</p>}
   {guideStatus === 'published' && version === 0 && <p>{t('The published summary stays visible while you edit. Save a draft before publishing a structured version or unpublishing.', '編輯時已發布的摘要仍然公開。請先保存草稿，再發布結構化版本或下架。')}</p>}
   {!studio && walkSupport === 'available' && singleDay && singleDay.stops.length < 3 && <button type="button" className="k-btn" disabled={pending || conflict || busy} onClick={startWalk}>{t('Set up a three-stop walk', '建立三站步行路線')}</button>}
   {persisted ? <SavedGuideCompletion attestationRefresh={attestationRefresh} guideId={id} actorId={actorId} revision={revision} dirty={dirty}
    payload={payload} guideStatus={guideStatus} fieldPrefix={fieldPrefix} readiness={readiness}
    savedStopIds={confirmedDraft.payload.content?.days.flatMap(day => day.stops.flatMap(stop => stop.walkStopId ?? [])) ?? []}
    requirements={requirements} verification={verification} onUnsavedChange={setPrivateDirty}/>
    : <section className="k-card" aria-labelledby={fieldPrefix+'-readiness'}>
    <h2 id={fieldPrefix+'-readiness'}>{t('Before publishing','發布前檢查')}</h2>
    <p>{t(`${readiness.dayCount} authored days · ${readiness.stopCount} stops`,`${readiness.dayCount} 個創作日期 · ${readiness.stopCount} 個站點`)}</p>
    {requirements}
    {revision < 1 && <p>{t('Save a draft first to add private evidence.', '請先儲存草稿，才可新增私人資料。')}</p>}
   </section>}
   <fieldset disabled={pending || conflict}><legend>{t('Guide details', '攻略資料')}</legend>{(['title', 'city', 'summary'] as const).map(key => <label key={key}>{({ title: t('Guide title', '攻略名稱'), city: t('Destination', '目的地'), summary: t('Summary', '摘要') })[key]}<input id={fieldPrefix+'-'+key} value={payload[key]} maxLength={key === 'summary' ? 4000 : key === 'city' ? 120 : 200} onChange={e => edit(p => ({ ...p, [key]: e.target.value }))}/></label>)}</fieldset>
   {!studio && (walkSupport === 'available' || payload.destinationSlug) && <fieldset disabled={pending || conflict}><legend>{t('Destination walk', '目的地路線')}</legend><label>{t('Destination', '目的地')}<select id={fieldPrefix+'-destination'} value={payload.destinationSlug ?? ''} onChange={e => edit(p => ({ ...p, destinationSlug: e.target.value || (walkSupport === 'legacy' ? undefined : '') }))}><option value="">{t('Not requested yet', '暫未指定')}</option>{destinations.map(option => <option key={option.slug} value={option.slug}>{option.name}</option>)}{payload.destinationSlug && !destinations.some(option => option.slug === payload.destinationSlug) && <option value={payload.destinationSlug}>{payload.destinationSlug}</option>}</select></label><p>{t('Operations reviews this destination before the route becomes public.', '營運核對目的地後，這條路線才會公開。')}</p></fieldset>}
   {!studio && singleDay && (walkSupport === 'available' || singleDay.fieldDirections) && <div id={fieldPrefix+'-walk'} tabIndex={-1}><WalkScouting stops={singleDay.stops} field={singleDay.fieldDirections} disabled={pending || conflict} change={fieldDirections=>edit(p=>({...p,content:{days:[{...p.content.days[0],fieldDirections}]}}))}/></div>}
    {singleDay?.fieldDirections && !completeDirections(singleDay.fieldDirections,singleDay.stops) && <p>{t('Complete the meeting point, check date and both walking legs before publishing.','發布前請填妥集合地點、核對日期及兩段步行指引。')}</p>}
    {id && (!isNew || revision > 0) && <GuidePricePanel guideId={id}/>}
   {payload.content.days.map((day, di) => <fieldset key={editor.keys[di].day} data-testid="editor-day" disabled={pending || conflict}><legend>{t(`Day ${day.offset + 1}`, `第 ${day.offset + 1} 日`)}</legend><label>{t('Day title', '日期名稱')}<input data-editor-focus={editor.keys[di].day} value={day.title} maxLength={200} onChange={e => edit(p => ({ ...p, content: { days: p.content.days.map((d, i) => i === di ? { ...d, title: e.target.value } : d) } }))}/></label>
    <div><button type="button" className="k-btn" disabled={di===0} onClick={()=>reorderDay(di,di-1)}>{t('Move day up','日期上移')}</button><button type="button" className="k-btn" disabled={di===payload.content.days.length-1} onClick={()=>reorderDay(di,di+1)}>{t('Move day down','日期下移')}</button><button type="button" className="k-btn" onClick={()=>{transform(e=>({payload:{...e.payload,content:{days:e.payload.content.days.filter((_,i)=>i!==di)}},keys:e.keys.filter((_,i)=>i!==di)}),editor.keys[di].day);focusAfterEdit("[data-editor-undo]");}}>{t('Delete day','刪除日期')}</button></div>
    {day.stops.map((stop, si) => <div key={editor.keys[di].stops[si]} data-testid="editor-stop">
     {canPick ? <WorldStopPicker placeId={stop.placeId} title={stop.title} disabled={busy || !!confirmation}
       suggestion={di === 0 && si === 0 && !dirty && !revision ? suggestion : null}
       onChange={(placeId, title) => changeStop(di, si, title === undefined ? {placeId} : {placeId, title})}/>
       : stop.placeId && <WorldStopSummary id={stop.placeId}/>}
     <label>{t('Stop title', '站點名稱')}<input id={fieldPrefix+`-stop-${di}-${si}`} data-editor-focus={editor.keys[di].stops[si]} value={stop.title} maxLength={200} onChange={e => changeStop(di, si, { title: e.target.value })}/></label><label>{t('Public description', '公開描述')}<textarea aria-label={t('Public description', '公開描述')} placeholder={singleDay?.stops.length === 3 ? t('Which exit, entrance or turn should a traveller look for?', '旅人應留意哪個出口、入口或轉彎位置？') : undefined} value={stop.description} maxLength={4000} onChange={e => changeStop(di, si, { description: e.target.value })}/></label><label>{t('Start time (HH:mm, optional)', '開始時間（HH:mm，可選）')}<input type="time" step={60} value={formatTimeOfDay(stop.startMinuteOfDay)} onChange={e => {const parsed=parseTimeOfDay(e.target.value);if(parsed.ok)changeStop(di,si,{startMinuteOfDay:parsed.minutes});}}/></label><label>{t('Duration in minutes (optional)', '停留分鐘（可選）')}<input type="number" min={1} max={1440} value={stop.durationMinutes ?? ''} onChange={e => changeStop(di, si, { durationMinutes: e.target.value === '' ? null : Number(e.target.value) })}/></label>
     <button type="button" className="k-btn" disabled={si===0} onClick={()=>reorderStop(di,si,si-1)}>{t('Move stop up','站點上移')}</button><button type="button" className="k-btn" disabled={si===day.stops.length-1} onClick={()=>reorderStop(di,si,si+1)}>{t('Move stop down','站點下移')}</button><button type="button" className="k-btn" onClick={()=>{transform(e=>({payload:{...e.payload,content:removeStop(e.payload.content,di,si)},keys:e.keys.map((k,i)=>i===di?{...k,stops:k.stops.filter((_,j)=>j!==si)}:k)}),editor.keys[di].stops[si]);focusAfterEdit("[data-editor-undo]");}}>{t('Delete stop','刪除站點')}</button>
    </div>)}
    {!day.stops.length&&<p>{t('No stops. Add an authored stop before publishing.','尚未加入站點，發布前請填寫創作站點。')}</p>}
    <button id={fieldPrefix+`-stops-${di}`} className="k-btn" disabled={day.stops.length >= 50 || payload.content.days.reduce((n, d) => n + d.stops.length, 0) >= 200} onClick={() => transform(e=>({payload:{...e.payload,content:{days:e.payload.content.days.map((d,i)=>i===di?{...d,stops:[...d.stops,emptyDraft().content.days[0].stops[0]]}:d)}},keys:e.keys.map((k,i)=>i===di?{...k,stops:[...k.stops,crypto.randomUUID()]}:k)}))}>{t('Add stop', '加入站點')}</button>
   </fieldset>)}
   {!payload.content.days.length&&<p>{t('No days. Add a day before publishing.','尚未加入日期，發布前請加入日期。')}</p>}
   <button id={fieldPrefix+'-days'} className="k-btn" disabled={pending || conflict || payload.content.days.length >= 30 || payload.content.days.some(d=>d.offset>=364)} onClick={() => transform(e=>({payload:{...e.payload,content:{days:[...e.payload.content.days,{...emptyDraft().content.days[0],offset:Math.max(-1,...e.payload.content.days.map(d=>d.offset))+1}]}},keys:[...e.keys,{day:crypto.randomUUID(),stops:[crypto.randomUUID()]}]}))}>{t('Add day', '加入一天')}</button>
   {undo && (!undo.placeChange || canPick) && <><button type="button" className="k-btn" data-editor-undo disabled={pending||conflict||(undo.placeChange && (busy || !!confirmation))} onClick={()=>{const restored=undo;transform(()=>restored.editor);focusItem(restored.focusKey);}}>{undo.placeChange ? t('Undo place change','復原地點變更') : t('Undo last deletion','復原上次刪除')}</button><p>{t('Undo is available until the next edit.','下一次修改前可復原此操作。')}</p></>}
   <button id={fieldPrefix+'-save'} className="k-btn" disabled={busy || pending || conflict} onClick={() => {if(studio){setConfirmation({action:'save',payload:JSON.stringify(payload)});setConfirmed(false);setPreview(true);}else return run('save');}}>{t('Save draft', '保存草稿')}</button><button type="button" className="k-btn" aria-expanded={preview} aria-controls={fieldPrefix+'-preview'} onClick={() => {setPreview(!preview); if(!preview) focusAfterEdit('#'+CSS.escape(fieldPrefix+'-preview'));}}>{t('Preview', '預覽')}</button>
   <div id={fieldPrefix+'-publish'} tabIndex={-1}>
   <button className="k-btn primary" disabled={busy || pending || conflict || dirty || revision < 1 || readiness.issues.length > 0 || (!!singleDay?.fieldDirections && !completeDirections(singleDay.fieldDirections,singleDay.stops))} onClick={() => {setConfirmation({action:'publish',payload:JSON.stringify(payload)});setConfirmed(false);setPreview(true);}}>{t('Publish structured version', '發布結構化版本')}</button>{guideStatus === 'published' && <button className="k-btn" disabled={busy || pending || conflict || dirty || revision < 1} onClick={() => {setConfirmation({action:'unpublish',payload:JSON.stringify(payload)});setConfirmed(false);setPreview(false);}}>{t('Unpublish guide', '下架攻略')}</button>}{guideStatus === 'published' && version > 0 && <button className="k-btn" disabled={busy || pending || conflict} onClick={() => run('withdraw')}>{t('Withdraw adoption', '撤回套用')}</button>}{discardAllowed && guideStatus === 'draft' && version === 0 && revision > 0 && <button className="k-btn" disabled={busy || pending || conflict || dirty} onClick={() => {setConfirmation({action:'discard',payload:JSON.stringify(payload)});setConfirmed(false);setPreview(false);}}>{t('Discard draft', '刪除草稿')}</button>}
   </div>
   {profilePublished === false && <p>{t('This guide can be published, but it will not appear publicly until you publish your creator profile.','此攻略可以發布，但在你發布創作者檔案前不會公開顯示。')} <Link href={href('studio')}>{t('Publish creator profile','發布創作者檔案')}</Link></p>}
   {studio&&<p>{t('This draft pins its source brief version. Later brief edits stay separate. Every save and publication checks source permission and requires confirmation.','此草稿保留交接時的 brief 版本；後續 brief 修改會分開保存。每次保存及發布仍會核對來源權限，並由你確認。')} <Link href={href('workroom/t/'+studio.threadId)}>{t('Open source brief','開啟來源 brief')}</Link></p>}
   {confirmation&&<section aria-label={confirmation.action==='unpublish'?t('Confirm unpublish','確認下架'):confirmation.action==='discard'?t('Confirm discard','確認刪除草稿'):t('Confirm complete content','確認完整內容')}><h2>{confirmation.action==='unpublish'?t('Confirm unpublish','確認下架'):confirmation.action==='discard'?t('Confirm discard','確認刪除草稿'):confirmation.action==='publish'?t('Confirm public publication','確認公開發布'):t('Confirm private draft save','確認私人草稿保存')}</h2><p>{confirmation.action==='unpublish'?t('This removes the guide from public view. Existing reader copies keep their private notes; their source is marked withdrawn. Published versions and edit history are preserved.','這會將攻略從公開視圖移除。既有旅人副本保留私人筆記，其來源會標記為已撤回；已發布版本及編輯紀錄仍然保留。'):confirmation.action==='discard'?t('This permanently deletes this never-published draft and its private completion sheet. Any unsaved evidence edits will be lost. This cannot be undone.','這會永久刪除這份從未發布的草稿及其私人攻略完成檢查表。所有未儲存的私人資料修改亦會遺失，無法復原。'):t('Review the complete preview below, including destination, descriptions and times. Publication is a separate action from saving.','請核對下方完整預覽，包括目的地、描述及時間。保存後仍須另外確認發布。')}</p><label><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>{confirmation.action==='unpublish'?t('I understand this removes public access.','我明白這會移除公開存取。'):confirmation.action==='discard'?t('I understand this permanently deletes this draft.','我明白這會永久刪除此草稿。'):t('I reviewed this content and have permission to use every included item.','我已核對完整內容，並有權使用每項已包含的資料。')}</label>{confirmation.action==='publish'&&id&&<DraftAttestation key={revision} guideId={id} draftRevision={revision} onAttested={recorded=>{if(recorded)setAttestationRefresh(value=>value+1);}}/>}<button className="k-btn primary" disabled={!confirmed||busy||pending||(conflict&&confirmation.action!=='save')||confirmation.payload!==JSON.stringify(payload)} onClick={()=>run(confirmation.action,confirmation.action==='save'&&conflict,true)}>{confirmation.action==='unpublish'?t('Confirm unpublish now','確認現在下架'):confirmation.action==='discard'?t('Confirm discard','確認刪除'):confirmation.action==='publish'?t('Confirm publication now','確認現在發布'):t('Confirm save','確認保存')}</button><button className="k-btn" onClick={()=>setConfirmation(null)}>{t('Cancel','取消')}</button></section>}
   {recovering&&actorId&&id&&<button className="k-btn" disabled={busy} onClick={async()=>{const generation=lifetime.current,edits=editRevision.current;setBusy(true);const module=await import('../../lib/studio/guide-editor');const result=await module.recoverStudioGuide(actorId,id);if(generation!==lifetime.current)return;setBusy(false);if(result.ok){acceptAck('draft' in result.data?result.data.draft:result.data,edits);setRecovering(false);setPending(false);setMessage(t('Earlier action checked against saved content.','已按保存內容核對上次操作。'));}else{setMessage(t('Outcome could not be verified. Keep the same request; no success is claimed.','未能核實結果。保留同一請求，尚未確認成功。'));if(!result.retryable){setRecovering(false);setPending(false);setLoaded(false);setEditor(editorState(emptyDraft(),()=>crypto.randomUUID()));setPreview(false);}}}}>{t('Check earlier action','核對上次操作')}</button>}
   {pending && !recovering && <button className="k-btn primary" disabled={busy} onClick={() => run(intent.current?.action ?? 'save')}>{t('Retry same action', '重試同一操作')}</button>}
   {conflict && <><p role="alert">{t('A newer source version or draft exists. Your input is retained. Review the published guide and reload the saved draft before continuing.', '已有較新的來源版本或草稿，輸入仍保留。請先核對已發布攻略及重新載入已保存草稿。')}</p><button className="k-btn" onClick={async () => { const r = await creators.get(id!,actorId ?? undefined); if (r.ok) { accept(r.data); setActionError(null); setSaveRejected(false); setMessage(''); setConfirmation(null); setConfirmed(false); } }}>{t('Reload saved draft (replace this form)', '載入已保存草稿（替換此表格）')}</button><button className="k-btn" disabled={busy} onClick={() => {if(studio){setConfirmation({action:'save',payload:JSON.stringify(payload)});setConfirmed(false);setPreview(true);}else void run('save', true);}}>{t('I reviewed the current version; save this draft', '我已核對目前版本，保存此草稿')}</button></>}
   {actionError && <p role="alert">{actionError.message}</p>}
   <p role="status">{status}</p>
   {guideStatus === 'draft' && version > 0 && <p>{t(`Unpublished · version ${version} history`, `已下架 · 第 ${version} 版紀錄`)}</p>}
    {version > 0 && guideStatus === 'published' && profilePublished !== false && <Link className="k-btn" href={href('g/' + id)}>{t('View published guide', '查看已發布攻略')}</Link>}
   <div id={fieldPrefix+'-preview'} tabIndex={-1} hidden={!preview}>
   {preview && singleDay?.stops.length === 3 && <WalkDraftPreview draft={payload} stopKeys={editor.keys[0].stops} />}
  {preview && singleDay?.stops.length !== 3 && <section aria-label={t('Guide preview', '攻略預覽')}><h2>{payload.title}</h2><p>{payload.city}</p><p>{payload.summary}</p>{payload.content.days.map((d, i) => <article key={editor.keys[i].day}><h3>{d.title || t(`Day ${d.offset + 1}`, `第 ${d.offset + 1} 日`)}</h3>{d.stops.map((s, j) => <div key={editor.keys[i].stops[j]}><h4>{s.title}</h4><p>{s.description}</p><p>{t('Start','開始')} {formatTimeOfDay(s.startMinuteOfDay)||'—'} · {t('Minutes','分鐘')} {s.durationMinutes??'—'}</p>{s.placeId && <WorldStopSummary id={s.placeId}/>}</div>)}</article>)}</section>}
   </div>
   {!persisted && verification}
   {id && <AvailabilityPanel guideId={id}/>}
  </WorldStopDirectory>}
 </section>;
}

// Export a stable entry for the local acceptance fixture; production uses CreatorWorkspace.
export const StudioCreatorEditor=CreatorEditor;
