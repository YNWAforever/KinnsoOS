'use client';
import Link from 'next/link';
import {useEffect, useRef, useState} from 'react';
import {readGuestTrips, saveGuestTrip} from '../../lib/trips/guest-drafts';
import {trackWalkEvent} from '../../lib/telemetry/pilot-client';
import {walkTripCopy, walkTripCopyId} from '../../lib/walks/trip-copy';
import type {Walk} from '../../lib/walks/plans';

export function WalkTripCopy({walk, tripsHref}: {walk: Walk; tripsHref: string}) {
  const [state, setState] = useState<'idle' | 'reading' | 'saved' | 'failed' | 'unknown'>('reading');
  const busy = useRef(false);
  const copyId = walkTripCopyId(walk.id);
  useEffect(() => {
    let current = true;
    void readGuestTrips().then(rows => {
      if (current) setState(rows.some(row => row.id === copyId) ? 'saved' : 'idle');
    }).catch(() => { if (current) setState('failed'); });
    return () => { current = false; };
  }, [copyId]);
  async function create() {
    if (busy.current || state === 'failed') return;
    busy.current = true;
    setState('reading');
    try {
      await saveGuestTrip(walkTripCopy(walk));
      void trackWalkEvent(walk.id, 'walk_trip_copy', walk.publicationId);
      setState('saved');
    } catch {
      setState('unknown');
    } finally {
      busy.current = false;
    }
  }
  return <div className="os-walk-copy">
    {state === 'saved'
      ? <><p role="status">行程副本已保存在此裝置，可加入私人筆記及調整站點。</p>
        <Link className="k-btn" href={tripsHref}>在行程頁核對及匯入帳戶</Link></>
      : <><button type="button" className="k-btn" disabled={state === 'reading' || state === 'failed'} onClick={() => void create()}>
        {state === 'unknown' ? '重試建立行程副本' : '建立可編輯的行程副本'}
      </button>
      {state === 'unknown' && <p role="alert">未能確認副本是否已保存。重試同一操作，不會建立第二份。</p>}
      {state === 'failed' && <p role="alert">此瀏覽器未能讀取裝置行程，副本未建立。</p>}</>}
  </div>;
}
