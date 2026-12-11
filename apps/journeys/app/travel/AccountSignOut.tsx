'use client';
import {useState} from 'react';
import {signOut} from '../[locale]/sign-in/actions';
import {clearAccountCaches,invalidateAccountViews} from '../../lib/trips/local-drafts';
import {useApp} from './ui';

export function AccountSignOut({label,redirectTo='home'}:{label:string;redirectTo?:'home'|'sign-in'}) {
  const {t,href}=useApp(),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const fail=()=>setMessage(t('Sign out was not confirmed. Please retry.','未確認登出，請重試。'));
  return <><button className="k-btn" disabled={busy} onClick={async()=>{
    setBusy(true);
    invalidateAccountViews(null);
    let cleared=true;
    try{await clearAccountCaches()}catch{cleared=false}
    try{
      const result=await signOut();
      if(result.ok){
        invalidateAccountViews(null);
        const target=redirectTo==='home'&&cleared?href(''):href('sign-in')+(cleared?'':'?notice=cleanup-failed');
        window.location.assign(target);
      }else fail();
    }catch{fail()}finally{setBusy(false)}
  }}>{label}</button>{message&&<p role="status">{message}</p>}</>;
}
