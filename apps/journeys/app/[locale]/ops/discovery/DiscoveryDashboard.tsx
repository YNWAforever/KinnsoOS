'use client';

import {useEffect, useState} from 'react';
import {subscribeAccountInvalidation} from '../../../../lib/trips/local-drafts';
import type {DiscoveryReport} from '../../../../lib/discovery-metrics/contracts';
import {parseReport, windows, type Days, type Language} from '../../../../lib/discovery-metrics/report';
import {getJourneyFlowReport} from '../../../../lib/journey-flow/report';
import {ReportView} from './ReportView';
import {TripIntentReport, type TripIntentReports} from './TripIntentReport';
import styles from './discovery.module.css';

type Scope = {actorId: string; locale: Language; discoveryEnabled: boolean; journeyEnabled: boolean};
type State = DiscoveryReport | 'loading' | 'error';

export function DiscoveryDashboard({actorId, locale, discoveryEnabled, journeyEnabled}: Scope) {
  const t = (en: string, zh: string) => locale === 'en' ? en : zh;
  const [days, setDays] = useState<Days>(28);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<State>('loading');
  const [tripIntent, setTripIntent] = useState<TripIntentReports | 'loading'>('loading');
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let active = true;
    let request: AbortController | undefined;
    function hide() {
      request?.abort();
      request = undefined;
      if (active) {
        setState('loading');
        setTripIntent('loading');
      }
    }
    function deny() {
      active = false;
      hide();
      setDenied(true);
    }
    async function load() {
      if (!active || document.hidden || request || (!discoveryEnabled && !journeyEnabled)) return;
      const controller = new AbortController();
      request = controller;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      const read: typeof fetch = async (input, init) => {
        const response = await fetch(input, {
          ...init, headers:{'X-Kinnso-Intent-Actor':actorId}, mode:'same-origin', credentials:'same-origin',
          cache:'no-store', redirect:'error', signal,
        });
        if (!controller.signal.aborted && (response.status === 401 || response.status === 403)) deny();
        return response;
      };
      async function loadDiscovery() {
        try {
          const response = await read('/api/ops/discovery?days=' + days);
          const body = response.ok ? await response.json() : null;
          const data = body?.ok === true ? parseReport(body.data,days,'api') : null;
          if (!controller.signal.aborted) setState(data ?? 'error');
        } catch {
          if (!controller.signal.aborted) setState('error');
        }
      }
      async function loadTripIntent() {
        const [weekly,monthly] = await Promise.all([
          getJourneyFlowReport(7,undefined,read), getJourneyFlowReport(28,undefined,read),
        ]);
        if (!controller.signal.aborted) setTripIntent({weekly,monthly});
      }
      try {
        await Promise.all([discoveryEnabled && loadDiscovery(),journeyEnabled && loadTripIntent()]);
      } finally {
        if (request === controller) request = undefined;
      }
    }
    function visibility() {
      if (document.hidden) hide();
      else void load();
    }
    const unsubscribe = subscribeAccountInvalidation(next => {
      if (next !== actorId) deny();
    });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', visibility);
    void load();
    const timer = window.setInterval(load, 60_000);
    return () => {
      active = false;
      request?.abort();
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', visibility);
      window.clearInterval(timer);
    };
  }, [actorId, days, revision, discoveryEnabled, journeyEnabled]);

  if (denied) return <section className={styles.card} role="alert">
    <p>{t('Your account or operations access has changed.', '你的帳戶或營運權限已變更。')}</p>
    <a className={styles.primary} href={'/' + locale + '/ops/discovery'}>{t('Check access again', '重新確認權限')}</a>
  </section>;

  return <div className={styles.stack}>
    {discoveryEnabled ? <>
      <div className={styles.toolbar}>
        <div className={styles.windows} role="group" aria-label={t('Reporting window', '報告時段')}>
          {windows.map(n => <button key={n} aria-pressed={days === n} onClick={() => {
            if (n !== days) {setState('loading'); setDays(n);}
          }}>{n}{t(' days', ' 天')}</button>)}
        </div>
        <a className={styles.external} rel="noopener noreferrer" target="_blank"
          href="https://search.google.com/search-console/performance/search-analytics?resource_id=https%3A%2F%2Fkinnso-os.vercel.app%2F">
          {t('Google search performance', 'Google 搜尋成效')} · Search Console ↗
        </a>
      </div>
      {state === 'loading' ? <p role="status">{t('Checking access and loading the report…', '正在確認權限及載入報告…')}</p>
        : state === 'error' ? <section role="alert" className={styles.card}>
          <p>{t('This report is temporarily unavailable.', '暫時無法載入報告。')}</p>
          <button className={styles.primary} onClick={() => {setState('loading'); setRevision(n => n + 1);}}>
            {t('Try again', '再試一次')}
          </button>
        </section>
        : <ReportView key={days} report={state} locale={locale}/>}
    </> : <p role="status">{t('Discovery reporting is turned off.', '探索成效報告已停用。')}</p>}
    <TripIntentReport locale={locale} reports={journeyEnabled ? tripIntent : {weekly:null,monthly:null}}/>
  </div>;
}
