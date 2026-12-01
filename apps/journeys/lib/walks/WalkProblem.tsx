'use client';
import {useEffect,useRef,useState} from 'react';

type Props = {publicationId:string; stopId:string; stopName:string};
export function WalkProblem({publicationId,stopId,stopName}:Props) {
  const [message,setMessage]=useState(''), [category,setCategory]=useState('directions');
  const [online,setOnline]=useState(true), [busy,setBusy]=useState(false), [uncertain,setUncertain]=useState(false);
  const [status,setStatus]=useState(''), [receipt,setReceipt]=useState('');
  const request=useRef<string|null>(null), sending=useRef(false);
  useEffect(()=>{
    const update=()=>setOnline(navigator.onLine);
    update(); window.addEventListener('online',update); window.addEventListener('offline',update);
    return ()=>{window.removeEventListener('online',update); window.removeEventListener('offline',update);};
  },[]);
  async function submit() {
    if (sending.current || receipt || !navigator.onLine || !message.trim()) return;
    sending.current=true; setBusy(true); setStatus('');
    request.current ??= JSON.stringify({requestId:crypto.randomUUID(),command:{type:'create',id:crypto.randomUUID(),
      subject:`步行路線 · ${stopName}`.slice(0,200),message:message.trim(),context:{type:'walk',id:publicationId,stopId,category}}});
    try {
      const response=await fetch('/api/support',{method:'POST',headers:{'Content-Type':'application/json'},body:request.current,signal:AbortSignal.timeout(15000)});
      const result=await response.json();
      if (response.ok && result.ok && typeof result.data?.id==='string') {setReceipt(result.data.id);setMessage('');return;}
      if (response.status>=500 || response.ok) throw Error('unconfirmed');
      request.current=null; setUncertain(false);
      setStatus([401,403].includes(response.status)?'請使用已同意參與此市場試行的旅客帳戶。':'未能提交，請核對資料後重試。');
    } catch {setUncertain(true);setStatus('尚未收到確認，請重試同一項回報。');}
    finally {sending.current=false;setBusy(false);}
  }
  return <details className="walk-problem"><summary>回報此站的路線問題</summary>
    {receipt ? <p role="status">已收到回報 · {receipt}</p> : <form onSubmit={e=>{e.preventDefault();void submit();}}>
      <fieldset disabled={busy || uncertain}><legend>{stopName}</legend><label>問題類別<select value={category} onChange={e=>setCategory(e.target.value)}>
        <option value="directions">步行指引</option><option value="access">通行障礙</option><option value="closure">通道關閉</option></select></label>
        <label>問題描述<textarea required maxLength={4000} value={message} onChange={e=>setMessage(e.target.value)}/></label></fieldset>
      {!online && <p role="status">連線後可提交。請保留此頁，已輸入的文字會留在這裡。</p>}
      {status && <p role="status">{status}</p>}
      <button type="submit" className="k-btn" disabled={busy || !online || !message.trim()}>{uncertain?'重試同一項回報':'提交路線問題'}</button>
    </form>}</details>;
}
