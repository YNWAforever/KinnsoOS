'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { PilotInterestLanguage } from '../../lib/pilot-interest/contracts';
import type { readOpsPilotInterest } from '../../lib/pilot-interest/repository';
import { useApp } from './ui';

type Language = 'all' | PilotInterestLanguage;
type Page = NonNullable<Awaited<ReturnType<typeof readOpsPilotInterest>>['data']>;
type Result = { status: 'loading' | 'forbidden' | 'unavailable' } | { status: 'ready'; page: Page };

export function OpsPilotInterest({ actorId, enabled }: { actorId: string | null; enabled: boolean }) {
  const { t, locale } = useApp();
  return <section className="k-page">
    <Link href={`/${locale}/ops`}>{t('Operations queue', '營運待辦')}</Link>
    <h1>{t('Pilot interest roster', '試行計劃意向名單')}</h1>
    <p>{t('Registering interest does not enroll anyone in the pilot.', '登記意向並不等於參加試行計劃。')}</p>
    {!enabled ? <p role="status">{t('The interest roster is unavailable.', '暫時無法查看意向名單。')}</p>
      : actorId ? <Roster key={actorId} actorId={actorId} />
      : <p role="alert">{t('Active Operations access is required.', '需要有效的營運存取權。')}</p>}
  </section>;
}

function Roster({ actorId }: { actorId: string }) {
  const { t, locale } = useApp();
  const [language, setLanguage] = useState<Language>('all');
  const [offsets, setOffsets] = useState([0]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>({ status: 'loading' });
  const offset = offsets[offsets.length - 1];

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const query = new URLSearchParams({ offset: String(offset) });
      if (language !== 'all') query.set('language', language);
      try {
        const response = await fetch(`/api/ops/pilot-interest?${query}`, {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'X-Kinnso-Intent-Actor': actorId },
          signal: controller.signal,
        });
        if (response.status === 401 || response.status === 403) {
          if (!controller.signal.aborted) setResult({ status: 'forbidden' });
          return;
        }
        if (!response.ok) throw new Error('Roster unavailable');
        const body: { ok: true; data: Page } = await response.json();
        if (!body.ok || !Array.isArray(body.data?.items)) throw new Error('Invalid roster response');
        if (!controller.signal.aborted) setResult({ status: 'ready', page: body.data });
      } catch {
        if (!controller.signal.aborted) setResult({ status: 'unavailable' });
      }
    }
    void load();
    return () => controller.abort();
  }, [actorId, attempt, language, offset]);

  function navigate(nextOffsets: number[]) {
    setResult({ status: 'loading' });
    setOffsets(nextOffsets);
  }

  const page = result.status === 'ready' ? result.page : null;
  const nextOffset = page?.nextOffset;
  const english = t('English', '英文');
  const chinese = t('Traditional Chinese (Hong Kong)', '繁體中文（香港）');

  return <>
    <label>
      {t('Chosen language', '所選語言')}{' '}
      <select value={language} onChange={event => {
        setLanguage(event.target.value as Language);
        navigate([0]);
      }}>
        <option value="all">{t('All languages', '所有語言')}</option>
        <option value="en">{english}</option>
        <option value="zh-HK">{chinese}</option>
      </select>
    </label>
    {result.status === 'loading' && <p role="status">{t('Loading roster…', '正在載入名單…')}</p>}
    {result.status === 'forbidden' && <p role="alert">{t('Active Operations access is required.', '需要有效的營運存取權。')}</p>}
    {result.status === 'unavailable' && <>
      <p role="alert">{t('The interest roster is unavailable.', '暫時無法查看意向名單。')}</p>
      <button className="k-btn" onClick={() => {
        setResult({ status: 'loading' });
        setAttempt(current => current + 1);
      }}>{t('Retry', '重試')}</button>
    </>}
    {page && <>
      <p role="status">{t('Total current interest', '目前意向總數')}{' '}{page.total.toLocaleString(locale)}</p>
      {page.items.length === 0 ? <p>{offset === 0
        ? t('No current interest matches this filter.', '目前沒有符合此篩選條件的意向登記。')
        : t('There are no entries on this page.', '此頁沒有登記。')}</p>
        : <div style={{ overflowX: 'auto' }}>
          <table>
            <thead><tr>
              <th scope="col">{t('Account email', '帳戶電郵')}</th>
              <th scope="col">{t('Chosen language', '所選語言')}</th>
              <th scope="col">{t('Notice version', '通知版本')}</th>
              <th scope="col">{t('Updated', '更新時間')}</th>
            </tr></thead>
            <tbody>{page.items.map(item => <tr key={item.userId}>
              <td>{item.email ?? t('Unavailable', '未提供')}</td>
              <td>{item.chosenLanguage === 'en' ? english : chinese}</td>
              <td>{item.noticeVersion}</td>
              <td><time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleString(locale)}</time></td>
            </tr>)}</tbody>
          </table>
        </div>}
      <nav aria-label={t('Roster pages', '名單分頁')}>
        {offsets.length > 1 && <button className="k-btn" onClick={() => navigate(offsets.slice(0, -1))}>{t('Previous page', '上一頁')}</button>}
        {typeof nextOffset === 'number' && Number.isInteger(nextOffset) && nextOffset > offset && nextOffset <= 2147483647 &&
          <button className="k-btn" onClick={() => navigate([...offsets, nextOffset])}>{t('Next page', '下一頁')}</button>}
      </nav>
    </>}
  </>;
}
