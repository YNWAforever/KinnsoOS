'use client';

import {useEffect, useRef, useState} from 'react';
import {usePathname, useSearchParams} from 'next/navigation';
import {analyticsConsentDecisionKey, readConsent} from '../../lib/telemetry/events';
import {
  registerReferralVisit, allowsAction, clickAction, excludedQuery, expiresAt, publicEntry, referralSource, type preference,
} from '../../lib/discovery-metrics/referral';

const copy = {
  en: ['Allow anonymous counts of search and AI referrals and selected link clicks for up to 7 days?', 'Allow', 'Decline', 'Stop anonymous referral counts', 'Couldn’t save your choice. Please try again.'],
  'zh-HK': ['允許匿名統計搜尋引擎及 AI 帶來的瀏覽次數和部分連結的點擊次數，最長 7 天？', '允許', '拒絕', '停止匿名統計流量來源', '未能儲存選擇，請重試。'],
  'zh-tw': ['允許匿名統計搜尋引擎和 AI 帶來的瀏覽次數與部分連結的點擊次數，最長 7 天？', '允許', '拒絕', '停止匿名統計流量來源', '無法儲存選擇，請再試一次。'],
  'zh-cn': ['允许匿名统计搜索引擎和 AI 带来的浏览次数及部分链接的点击次数，最长 7 天？', '允许', '拒绝', '停止匿名统计流量来源', '无法保存选择，请重试。'],
  ja: ['検索や AI からのアクセスと一部のリンクのクリックを最長 7 日間、匿名で集計してもよいですか？', '許可する', '拒否する', '流入元の匿名集計を停止する', '設定を保存できませんでした。もう一度お試しください。'],
  ko: ['검색 및 AI를 통한 방문과 일부 링크 클릭을 최대 7일 동안 익명으로 집계해도 될까요?', '허용', '거절', '유입 경로 익명 집계 중지', '선택을 저장하지 못했습니다. 다시 시도해 주세요.'],
  th: ['อนุญาตให้นับการเข้าชมจากการค้นหาและ AI รวมถึงการคลิกลิงก์บางรายการแบบไม่ระบุตัวตนเป็นเวลาไม่เกิน 7 วันไหม', 'อนุญาต', 'ปฏิเสธ', 'หยุดนับการเข้าชมแบบไม่ระบุตัวตน', 'บันทึกการเลือกไม่ได้ โปรดลองอีกครั้ง'],
};

type Props = {initial: ReturnType<typeof preference>; blocked: boolean; generalEnabled: boolean};

// Only a stop can be shared by browser storage. A grant needs the HttpOnly cookie.
const denialKey = 'kinnso.discovery.denial.v1';
function deniedLocally() {
  const marker = localStorage.getItem(denialKey);
  if (marker === null) return false;
  const expiry = Number(/^denied:(\d{13})$/.exec(marker)?.[1]);
  if (expiry <= Date.now()) {
    localStorage.removeItem(denialKey);
    return false;
  }
  return true;
}

function permitted(generalEnabled: boolean) {
  const browser = navigator as Navigator & {globalPrivacyControl?: boolean};
  if (browser.globalPrivacyControl || browser.doNotTrack === '1' || browser.webdriver) return false;
  try {
    // Storage events arrive asynchronously. Read again immediately before each send.
    if (deniedLocally()) return false;
    const stored = localStorage.getItem(analyticsConsentDecisionKey);
    if (stored === 'denied') return false;
    // A general grant never substitutes for the separate discovery cookie.
    return !generalEnabled || stored === null || readConsent(localStorage).consent === 'accepted';
  } catch { return false; }
}

// Next keeps the root layout across transitions. Compare against the browser's
// original document without saving a URL, search term, or campaign in state.
function originalVisit() {
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (!nav || nav.type !== 'navigate' || (nav.responseStatus && nav.responseStatus !== 200)) return false;
  const original = new URL(nav.name);
  return original.pathname === location.pathname && original.search === location.search &&
    !excludedQuery(location.search) && !excludedQuery(location.hash.slice(1));
}

function post(payload: object, choice = false) {
  return fetch('/api/telemetry/discovery', {
    method:'POST', mode:'same-origin', credentials:'same-origin', redirect:'error',
    referrerPolicy:'origin', keepalive:true, signal:AbortSignal.timeout(5000),
    headers:{'Content-Type':'application/json', ...(choice
      ? {'X-Kinnso-Discovery':'consent'} : {'X-Kinnso-Analytics-Consent':'accepted'})},
    body:JSON.stringify(payload),
  });
}

export function DiscoveryReferral({initial, blocked, generalEnabled}: Props) {
  const pathname = usePathname();
  const query = useSearchParams();
  const [decision, setDecision] = useState<Props['initial'] | 'withdraw-only'>(initial);
  const [offer, setOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const ended = useRef(false);
  const landed = useRef(false);
  const stopped = useRef(false);

  useEffect(() => {
    // A later layout response can reveal a grant, but cannot start a new visit.
    if (decision === 'unknown' && typeof initial === 'number') setDecision('withdraw-only');
    const entry = publicEntry(pathname);
    if (!entry || !originalVisit()) ended.current = true;
    if (!entry || decision === 'denied') {
      setOffer(false);
      return;
    }
    const workbench = generalEnabled && (entry.locale === 'en' || entry.locale === 'zh-HK') &&
      ['home','explore','guide'].includes(entry.surface);
    function eligible() {
      return !blocked && !ended.current && !stopped.current && originalVisit() && permitted(generalEnabled) &&
        document.visibilityState === 'visible' && referralSource(document.referrer);
    }
    function update() {
      // Keep preference UI synchronized even after attribution has ended.
      if (!stopped.current) {
        try {
          if (deniedLocally()) {
            stopped.current = true;
            setDecision('denied');
            setOffer(false);
            return;
          }
        } catch { setOffer(false); return; }
      }
      const source = eligible();
      setOffer(Boolean(source) && !workbench && decision === 'unknown');
      if (!source || typeof decision !== 'number' || decision <= Date.now() || landed.current) return;
      landed.current = true;
      void post({...entry, source, event:'landing'}).catch(() => {});
    }
    function click(event: MouseEvent) {
      if (!landed.current || !event.isTrusted || typeof decision !== 'number' || decision <= Date.now()) return;
      const source = eligible();
      if (!source || !(event.target instanceof Element)) return;
      const link = event.target.closest('a[href]');
      if (!(link instanceof HTMLAnchorElement)) return;
      const action = clickAction(link);
      if (action && entry && allowsAction(entry,action)) void post({...entry,source,event:action}).catch(() => {});
    }
    function leave() {
      ended.current = true;
      setOffer(false);
    }
    const unregister = registerReferralVisit(() =>
      typeof decision === 'number' && decision > Date.now() ? eligible() || null : null);
    update();
    window.addEventListener('pagehide',leave);
    window.addEventListener('popstate',leave);
    window.addEventListener('storage',update);
    window.addEventListener('pageshow',update);
    document.addEventListener('visibilitychange',update);
    if (!blocked && !ended.current && typeof decision === 'number') document.addEventListener('click',click,true);
    return () => {
      unregister();
      window.removeEventListener('pagehide',leave);
      window.removeEventListener('popstate',leave);
      window.removeEventListener('storage',update);
      window.removeEventListener('pageshow',update);
      document.removeEventListener('visibilitychange',update);
      document.removeEventListener('click',click,true);
    };
  }, [pathname,query,decision,initial,blocked,generalEnabled]);

  async function choose(accepted: boolean) {
    if (busy || (accepted && (ended.current || !originalVisit() || !permitted(generalEnabled)))) return;
    if (!accepted) {
      stopped.current = true;
      try { localStorage.setItem(denialKey, 'denied:'+expiresAt()); }
      catch { /* Still stop this document and request server withdrawal. */ }
    }
    setBusy(true);
    setFailed(false);
    try {
      const response = await post({accepted}, true);
      if (!response.ok) throw new Error();
      setDecision(accepted && !stopped.current ? expiresAt() : 'denied');
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  const page = publicEntry(pathname);
  const withdrawable = decision !== 'unknown' || typeof initial === 'number';
  if (!page || decision === 'denied' || (!withdrawable && !offer)) return null;
  const [question, allow, decline, withdraw, error] = copy[page.locale];
  return <aside lang={page.locale} aria-label={question} aria-busy={busy}
    style={{display:'flex',flexWrap:'wrap',alignItems:'center',justifyContent:'center',gap:10,
      padding:'16px 20px calc(88px + env(safe-area-inset-bottom))',fontSize:'0.9rem'}}>
    {!withdrawable && <>
      <span>{question}</span>
      <button type="button" className="k-btn" disabled={busy} onClick={() => void choose(true)}>{allow}</button>
    </>}
    <button type="button" className="k-btn" disabled={busy} onClick={() => void choose(false)}>
      {withdrawable ? withdraw : decline}
    </button>
    {failed && <span role="alert">{error}</span>}
  </aside>;
}
