'use client';
import {useLayoutEffect,useRef,useState} from 'react';
import {signOut} from '../[locale]/sign-in/actions';
import {accountCacheForSignOut,clearAccountCaches,invalidateAccountViews,type AccountCacheStatus} from '../../lib/trips/local-drafts';
import {Modal,useApp} from './ui';

type Warning=AccountCacheStatus|'unavailable';

export function AccountSignOut({label,redirectTo='home'}:{label:string;redirectTo?:'home'|'sign-in'}) {
  const {t,href,journeyFlowEnabled}=useApp();
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [warning,setWarning]=useState<Warning|null>(null);
  const lock=useRef(false),mounted=useRef(false),trigger=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false};
  },[]);

  async function attempt(confirmed?:Warning){
    if(lock.current)return;
    lock.current=true;
    setBusy(true);
    setMessage('');
    try{
      const status=await accountCacheForSignOut().catch(()=>null);
      if(!mounted.current)return;
      if(confirmed&&confirmed!=='unavailable'&&status&&confirmed.ownerId!==status.ownerId){
        setWarning(null);
        setMessage(t('Account changed. Reload before signing out.','帳戶已變更，請重新載入再登出。'));
        return;
      }
      if(!status&&confirmed!=='unavailable'){setWarning('unavailable');return}
      if(status?.hasUnsynced&&!confirmed){setWarning(status);return}
      setWarning(null);
      const result=await signOut();
      if(!result.ok)throw Error('SIGN_OUT_UNCONFIRMED');

      // Invalidate mounted workspaces before cleanup and tabs that opened
      // during cleanup afterwards. A failed action must leave both intact.
      invalidateAccountViews(null,journeyFlowEnabled===true);
      let cleared=false;
      if(status){
        try{await clearAccountCaches(status.ownerId);cleared=true}catch{/* Show cleanup instructions below. */}
      }
      invalidateAccountViews(null,journeyFlowEnabled===true);
      const target=redirectTo==='home'&&cleared?href(''):href('sign-in')+(cleared?'':'?notice=cleanup-failed');
      window.location.assign(target);
    }catch{
      setMessage(t('Sign out was not confirmed. Your local edits were kept. Please retry.','未確認登出，本機修改已保留，請重試。'));
    }finally{
      lock.current=false;
      setBusy(false);
    }
  }

  const cancel=()=>{if(!lock.current)setWarning(null)};
  return <>
    <button ref={trigger} type="button" className="k-btn" disabled={busy||!!warning} onClick={()=>void attempt()}>{label}</button>
    {message&&<p role="status">{message}</p>}
    {warning&&<Modal title={t('Sign out and remove local edits?','登出並移除本機修改？')} onClose={cancel} closeDisabled={busy} returnFocus={trigger.current}>
      <div className="k-modal-body">
        <p>{warning==='unavailable'
          ?t('We couldn’t check this browser for unsynced changes. Signing out may remove them.','未能檢查此瀏覽器有否尚未同步的修改。登出可能會移除這些修改。')
          :t('Signing out removes unsynced account edits from this browser. Stay signed in to review and retry them first.','登出會移除此瀏覽器中尚未同步的帳戶修改。請保持登入，先核對並重試保存。')}</p>
        <p>{t('Saved device-only drafts stay here. Signing out won’t cancel booking requests already sent.','已保存的裝置草稿會保留。登出不會取消已送出的預訂申請。')}</p>
        <div className="k-actions">
          <button type="button" className="k-btn primary" disabled={busy} onClick={cancel}>{t('Stay signed in','保持登入')}</button>
          <button type="button" className="k-btn" disabled={busy} onClick={()=>void attempt(warning)}>{warning==='unavailable'?t('Sign out anyway','仍要登出'):t('Discard local edits and sign out','放棄本機修改並登出')}</button>
        </div>
      </div>
    </Modal>}
  </>;
}
