'use client';
import { useEffect, useRef, useState } from 'react';
import type { ExperienceEntry, ExperienceList, ExperiencePage, ExperienceStatus } from '../../lib/bookings/experience-history';
import { request } from '../../lib/trips/repository';
import { useApp } from './ui';

const endpoint = '/api/booking-requests/experiences';
const statuses: Record<ExperienceStatus, [string, string]> = {
  pending_payment: ['Payment pending', '待付款'],
  confirmed: ['Confirmed', '已確認'],
  completed: ['Completed', '已完成'],
  cancelled: ['Cancelled', '已取消'],
  refunded: ['Refunded', '已退款'],
};

type Props = { actorId: string; onExpired: () => void };

function Records({ list, actorId, onExpired }: Props & { list: ExperienceList }) {
  const { t, href, locale } = useApp();
  const saved = list === 'saved';
  const [items, setItems] = useState<ExperienceEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [page, setPage] = useState({ after: '', attempt: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const deletion = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(false);
    const params = new URLSearchParams({ list });
    if (page.after) params.set('after', page.after);
    void request<ExperiencePage>(`${endpoint}?${params}`, 'GET', undefined, controller.signal, actorId).then(result => {
      if (controller.signal.aborted) return;
      setLoading(false);
      if (!result.ok) {
        if (result.code === 'AUTH_REQUIRED' || result.code === 'FORBIDDEN') onExpired();
        else setError(true);
        return;
      }
      if (result.data?.actorId !== actorId) { onExpired(); return; }
      if (!Array.isArray(result.data.items)) { setError(true); return; }
      setItems(current => page.after ? [...current, ...result.data.items] : result.data.items);
      setCursor(result.data.nextCursor);
    });
    return () => controller.abort();
  }, [actorId, list, onExpired, page]);

  useEffect(() => () => deletion.current?.abort(), [actorId]);

  async function remove(id: string) {
    if (deletion.current || !saved) return;
    const controller = new AbortController();
    deletion.current = controller;
    setRemoving(id); setNotice('');
    const result = await request<{ id: string }>(`${endpoint}?id=${encodeURIComponent(id)}`, 'DELETE', undefined, controller.signal, actorId);
    if (controller.signal.aborted) return;
    deletion.current = null;
    setRemoving(null);
    if (!result.ok && (result.code === 'AUTH_REQUIRED' || result.code === 'FORBIDDEN')) { onExpired(); return; }
    if (result.ok && result.data?.id === id) {
      setItems(current => current.filter(item => item.id !== id));
      setNotice(t('Removed from saved experiences.', '已從收藏的體驗中移除。'));
    } else {
      setNotice(t('Removal could not be confirmed. Check the refreshed list before retrying.', '未能確認是否已移除。請先查看更新後的清單，再決定是否重試。'));
      setPage(current => ({ after: '', attempt: current.attempt + 1 }));
    }
  }

  return (
    <section className="k-card" data-testid={`experience-${list}`} aria-labelledby={`experience-${list}-title`}>
      <h2 id={`experience-${list}-title`}>{saved ? t('Saved experiences', '收藏的體驗') : t('Experience bookings', '體驗預訂紀錄')}</h2>
      {items.length > 0 && <ul style={{ padding: 0, listStyle: 'none' }}>
        {items.map(({ id, experience, booking, createdAt }) => (
          <li key={id} style={{ overflowWrap: 'anywhere', marginBlock: '1rem' }}>
            {experience ? <>
              <strong><a href={href('experiences/' + encodeURIComponent(experience.slug))}>{experience.title}</a></strong>
              <p className="k-meta">{experience.merchant} · {experience.city}</p>
            </> : <strong>{t('Experience unavailable', '體驗暫未能查看')}</strong>}
            <p className="k-meta">{saved ? t('Saved on', '收藏日期') : t('Record created', '預訂紀錄日期')} <time dateTime={createdAt}>{new Date(createdAt).toLocaleDateString(locale)}</time></p>
            {booking && <>
              <p>{t(...statuses[booking.status])} · {t('Quantity', '數量')} {booking.quantity} · {booking.currency} {booking.totalAmount.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
              {booking.date && <p>{t('Experience date', '體驗日期')} <time dateTime={booking.date}>{booking.date}</time></p>}
              <p className="k-meta">{t('Booking reference', '預訂編號')} {id}</p>
            </>}
            {saved && <button className="k-btn" type="button" disabled={Boolean(removing) || loading} onClick={() => void remove(id)}>
              {removing === id ? t('Removing…', '移除中…') : t('Remove from saved', '從收藏中移除')}
            </button>}
          </li>
        ))}
      </ul>}
      {notice && <p role="status">{notice}</p>}
      {loading ? <p role="status">{t('Loading…', '載入中…')}</p> : error ? (
        <p role="alert">{t('Could not load this list.', '未能載入清單。')} <button className="k-btn" type="button" onClick={() => setPage(current => ({ ...current, attempt: current.attempt + 1 }))}>{t('Retry', '重試')}</button></p>
      ) : cursor ? (
        <button className="k-btn" type="button" disabled={Boolean(removing)} onClick={() => setPage({ after: cursor, attempt: 0 })}>{t('Load earlier records', '載入較早紀錄')}</button>
      ) : items.length === 0 && <p>{saved ? t('No saved experiences.', '尚未收藏體驗。') : t('No experience bookings.', '尚未有體驗預訂紀錄。')}</p>}
    </section>
  );
}

export function ExperienceHistory(props: Props) {
  const { t, href } = useApp();
  return (
    <div style={{ display: 'grid', gap: '1rem', marginTop: '1rem' }}>
      <Records {...props} list="bookings" />
      <Records {...props} list="saved" />
      <div className="k-actions">
        <a className="k-btn" href={href('trips')}>{t('Back to trips', '返回旅程')}</a>
        <a className="k-btn" href={href('bookmarks')}>{t('Saved guides', '收藏的攻略')}</a>
        <a className="k-btn" href={href('support')}>{t('Get help with a booking', '查詢預訂')}</a>
      </div>
    </div>
  );
}
