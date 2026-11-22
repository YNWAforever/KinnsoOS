'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { walkChangeEvent, walkProgress } from '../../lib/walks/device-walks';

type CompletionWalk = { id: string; title: string; stops: { id: string; reviewedId?: string; name: string }[] };

/** Shown only once every stop of the saved walk is marked on this device. */
export function WalkCompletion({ walk, hubHref }: { walk: CompletionWalk; hubHref: string }) {
  const [walked, setWalked] = useState(false);
  useEffect(() => {
    const read = () => {
      try { setWalked(walkProgress(walk, key => localStorage.getItem(key)).complete); }
      catch { setWalked(false); }
    };
    read();
    window.addEventListener('storage', read);
    window.addEventListener(walkChangeEvent, read);
    return () => {
      window.removeEventListener('storage', read);
      window.removeEventListener(walkChangeEvent, read);
    };
  }, [walk]);
  if (!walked) return null;
  return <p className="os-walk-complete" role="status">已完成這條路線 · <Link href={hubHref}>查看我的其他路線</Link></p>;
}
