'use client';
import {useEffect, useState} from 'react';
import {rememberWalkVersion, seenWalkVersion, walkUpdateState} from '../../lib/walks/version-watch';

/** Tells a returning traveller when the approved creator version changed under a saved route. */
export function WalkUpdateNotice({walkId, version}:{walkId:string; version:number}) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let seen: number | null = null;
    try { seen = seenWalkVersion(key => localStorage.getItem(key), walkId); } catch { return; }
    const state = walkUpdateState(seen, version);
    if (state === 'first-seen') {
      try { rememberWalkVersion(localStorage, walkId, version); } catch { /* Without storage the notice simply stays hidden. */ }
    }
    setShow(state === 'updated');
  }, [walkId, version]);
  function acknowledge() {
    try { rememberWalkVersion(localStorage, walkId, version); } catch { /* Hide regardless; the next visit decides again. */ }
    setShow(false);
  }
  if (!show) return null;
  return <div className="os-walk-update" role="status">
    <p>路線已更新至第 {version} 版。創作者發布了新版本，已儲存路線的站點可能已改變，請重新核對。</p>
    <div className="k-actions">
      <button type="button" className="k-btn" onClick={acknowledge}>我已核對</button>
    </div>
  </div>;
}
