'use client';
import { useEffect, useRef, useState } from 'react';
import { useApp } from './ui';

const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 3 * 1024 * 1024;

export function CreatorAvatar({ initialUrl, displayName, refreshOnMount = true }: { initialUrl: string | null; displayName: string; refreshOnMount?: boolean }) {
  const { t } = useApp();
  const [url, setUrl] = useState<string | null>(initialUrl);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!refreshOnMount || initialUrl) return;
    let active = true;
    fetch('/api/creator/profile', { cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(payload => { if (active && typeof payload?.data?.avatarUrl === 'string') setUrl(payload.data.avatarUrl); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [initialUrl, refreshOnMount]);

  async function upload(file: File) {
    if (!ACCEPTED.includes(file.type)) { setMessage(t('Choose a JPG, PNG or WebP image.', '請選擇 JPG、PNG 或 WebP 圖片。')); return; }
    if (file.size > MAX_BYTES) { setMessage(t('The photo must be 3 MB or smaller.', '照片必須為 3 MB 或以下。')); return; }
    setBusy(true); setMessage('');
    try {
      const prepared = await fetch('/api/creator/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mime: file.type, size: file.size }),
      });
      const target = prepared.ok ? (await prepared.json().catch(() => null))?.data : null;
      if (!target?.path || typeof target.uploadUrl !== 'string') throw new Error('prepare');
      const uploaded = await fetch(target.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      if (!uploaded.ok) throw new Error('upload');
      const confirmed = await fetch('/api/creator/avatar/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: target.path, requestId: crypto.randomUUID() }),
      });
      const result = confirmed.ok ? (await confirmed.json().catch(() => null))?.data : null;
      if (typeof result?.avatarUrl !== 'string') throw new Error('confirm');
      setUrl(result.avatarUrl);
      setMessage(t('Profile photo updated.', '個人照片已更新。'));
    } catch {
      setMessage(t('The photo could not be uploaded. Try a smaller JPG, PNG or WebP.', '照片未能上載，請嘗試較小的 JPG、PNG 或 WebP。'));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function remove() {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/creator/avatar', { method: 'DELETE' });
      if (!response.ok) throw new Error('remove');
      setUrl(null);
      setMessage(t('Profile photo removed.', '個人照片已移除。'));
    } catch {
      setMessage(t('The photo could not be removed. Try again.', '未能移除照片，請重試。'));
    } finally {
      setBusy(false);
    }
  }

  const initials = [...displayName.trim()].slice(0, 2).join('') || 'K';
  return (
    <div className="k-avatar-editor" data-testid="creator-avatar" data-state={busy ? 'busy' : 'ready'}>
      <p className="k-eyebrow">{t('Profile photo', '個人照片')}</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        {url
          ? <img data-testid="creator-avatar-image" src={url} alt="" width={96} height={96} loading="lazy" referrerPolicy="no-referrer" style={{ width: 96, height: 96, borderRadius: '50%', objectFit: 'cover' }} />
          : <span data-testid="creator-avatar-initials" className="k-avatar large" aria-hidden="true">{initials}</span>}
        <div>
          <label className="k-btn" style={{ display: 'inline-block' }}>
            {busy ? t('Uploading…', '上載中…') : t('Upload photo', '上載照片')}
            <input ref={input} type="file" accept={ACCEPTED.join(',')} hidden disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
          </label>
          {url && <button type="button" className="k-btn" disabled={busy} onClick={() => void remove()}>{t('Remove photo', '移除照片')}</button>}
          <p className="k-meta">{t('JPG, PNG or WebP up to 3 MB; cropped to a square.', 'JPG、PNG 或 WebP，上限 3 MB，會裁成正方形。')}</p>
        </div>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
