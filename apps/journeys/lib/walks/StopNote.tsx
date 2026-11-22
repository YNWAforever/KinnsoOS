'use client';
import { useEffect, useState } from 'react';
import { clearStopNote, readStopNote, saveStopNote, stopNoteLimit } from '../../lib/walks/stop-notes';
import { walkChangeEvent } from '../../lib/walks/device-walks';

type NoteStop = { id: string; name: string; reviewedId?: string };

/** A private note on one stop. It is written to this browser only and never sent anywhere. */
export function StopNote({ walkId, stop, headingId }: { walkId: string; stop: NoteStop; headingId?: string }) {
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState(false);
  const fieldId = `walk-note-${walkId}-${stop.id}`.replace(/[^\w-]/g, '-');
  const { id: stopId, reviewedId } = stop;
  useEffect(() => {
    try { setText(readStopNote(key => localStorage.getItem(key), walkId, { id: stopId, name: '', reviewedId })); }
    catch { setText(''); }
    setStatus('');
  }, [walkId, stopId, reviewedId]);
  function save() {
    try {
      const stored = saveStopNote(localStorage, walkId, stop, text);
      setText(stored);
      setFailed(false);
      setStatus(stored ? '已保存於此裝置。' : '已清除筆記。');
      window.dispatchEvent(new Event(walkChangeEvent));
    } catch { setFailed(true); setStatus('此瀏覽器未能保存筆記。'); }
  }
  function clear() {
    try { clearStopNote(localStorage, walkId, stop); } catch { /* The field below still reflects what is typed. */ }
    setText('');
    setFailed(false);
    setStatus('已清除筆記。');
    window.dispatchEvent(new Event(walkChangeEvent));
  }
  return <div className="os-stop-note">
    <label htmlFor={fieldId}>我的筆記（只存於此裝置）</label>
    <textarea id={fieldId} maxLength={stopNoteLimit} value={text} aria-describedby={headingId}
      onChange={event => { setText(event.target.value); setStatus(''); setFailed(false); }} />
    <div className="k-actions">
      <button type="button" className="k-btn" onClick={save}>儲存筆記</button>
      <button type="button" className="k-btn" onClick={clear} disabled={!text}>清除筆記</button>
    </div>
    {text.length >= stopNoteLimit && <p>已達字數上限。</p>}
    {status && <p role={failed ? 'alert' : 'status'}>{status}</p>}
  </div>;
}
