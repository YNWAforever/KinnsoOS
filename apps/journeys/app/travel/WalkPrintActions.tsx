'use client';
import { useState } from 'react';
import { walkSheetText } from '../../lib/walks/walk-sheet';
import type { Walk } from '../../lib/walks/plans';

/** Print and copy the same street sheet text; nothing here needs a network. */
export function WalkPrintActions({ walk }: { walk: Walk }) {
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState(false);
  const [fallback, setFallback] = useState('');
  async function copy() {
    setStatus('');
    setFallback('');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard');
      await navigator.clipboard.writeText(walkSheetText(walk));
      setFailed(false);
      setStatus('已複製全部步行指示。');
    } catch {
      setFailed(true);
      setFallback(walkSheetText(walk));
      setStatus('未能自動複製，請長按選取文字。');
    }
  }
  return <div className="os-walk-print">
    <div className="k-actions">
      <button type="button" className="k-btn" onClick={() => window.print()}>列印路線</button>
      <button type="button" className="k-btn" onClick={() => void copy()}>複製全部指示</button>
    </div>
    {status && <p role={failed ? 'alert' : 'status'}>{status}</p>}
    {fallback && <textarea readOnly aria-label="步行指示文字" value={fallback} onFocus={event => event.currentTarget.select()} />}
  </div>;
}
