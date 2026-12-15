import type {ReactNode} from 'react';
import type {Language} from '../../../../lib/discovery-metrics/report';
import {JOURNEY_STAGES, type JourneyStage} from '../../../../lib/journey-flow/contracts';
import {journeyFlowRates, journeyRateBase, type JourneyFlowReport} from '../../../../lib/journey-flow/report';
import {Breakdown, sourceLabel, type TableRow} from './ReportView';
import styles from './discovery.module.css';

export type TripIntentReports = {weekly: JourneyFlowReport | null; monthly: JourneyFlowReport | null};
type Count = JourneyFlowReport['stages'][number];

function breakdownRows<T extends Count>(counts: T[], identify: (row: T) => string, label: (row: T) => ReactNode): TableRow[] {
  const groups = new Map<string,{label: ReactNode; counts: Map<JourneyStage,number>}>();
  for (const row of counts) {
    const key = identify(row);
    const group = groups.get(key) ?? {label:label(row),counts:new Map()};
    group.counts.set(row.stage,row.flows);
    groups.set(key,group);
  }
  return Array.from(groups, ([key,group]) => ({
    key, cells:[group.label,...JOURNEY_STAGES.map(stage => group.counts.get(stage) ?? 0)],
  }));
}

export function TripIntentReport({locale,reports}: {locale: Language; reports: TripIntentReports | 'loading'}) {
  const t = (en: string, zh: string) => locale === 'en' ? en : zh;
  const stages = {
    plan_started:t('Planning started','開始規劃'),
    planner_opened:t('Planner opened','開啟規劃工具'),
    device_trip_saved:t('Trip saved on device','已儲存至裝置的行程'),
    account_trip_saved:t('Confirmed account trip','已確認的帳戶行程'),
    matched_guide_opened:t('Matching guide opened','開啟相符攻略'),
    matched_guide_bookmarked:t('Matching guide bookmarked','收藏相符攻略'),
    trip_returned:t('Returned to account trip','再次開啟帳戶行程'),
    booking_interest:t('Booking request recorded','已記錄預訂請求'),
  };
  const surfaces = {city:t('City','城市'),place:t('Place','景點'),answer:t('Travel answer','旅遊解答')};
  const empty = t('No consented activity recorded in the retained data.', '保留資料內未錄得已同意追蹤的活動。');
  const unavailable = t('Measurement unavailable.', '暫無量測資料。');
  const missing = t('Unavailable','暫無資料');
  const labels = [t('Stage','階段'),t('Observed flows','觀察到的流程')];
  const percent = new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:1});

  let content;
  if (reports === 'loading') {
    content = <p role="status">{t('Loading trip-intent measurement…','正在載入行程意向量測…')}</p>;
  } else {
    const {monthly} = reports;
    const weekly = reports.weekly?.stages.some(({stage,flows}) => stage === 'plan_started' && flows > 0)
      ? reports.weekly : null;
    const rates = weekly && journeyFlowRates(weekly);
    const monthlyLabels = [t('Group','分組'),...JOURNEY_STAGES.map(stage => stages[stage])];
    const publicContent = ({surface,locale,content}: JourneyFlowReport['byContent'][number]) => {
      const qid = content.toLowerCase();
      const label = content + ' · ' + locale;
      if (surface === 'answer') return <a href={'/' + locale + '/readings#answer-' + content}>{label}</a>;
      const path = '/' + locale + '/places/' + (surface === 'city' ? 'cities/' : '') + qid;
      return <a href={path}>{label}</a>;
    };
    const contentKey = (row: JourneyFlowReport['byContent'][number]) => [row.surface,row.locale,row.content].join('|');
    const weeklyTitle = t('Seven-day completed cohort','已完成觀察的七天群組');
    const weeklyShelfTitle = t('Weekly guide shelf empty rate','每週攻略列表空白比率');
    const monthlyTitle = t('28-day stage counts','28 天各階段次數');
    const monthlyShelfTitle = t('28-day guide shelf counts','28 天攻略列表次數');
    content = <>
      {!weekly && !monthly && <p role="status">{unavailable}</p>}
      {(weekly || monthly) && <>
        <p>{t('Raw observations expire after seven days. The weekly cohort counts distinct flows per stage. The 28-day report counts recorded events, including separate requests.',
          '原始記錄保留七天。每週群組按階段統計不同流程，28 天報告統計已記錄事件，包括每項獨立請求。')}</p>
        {weekly && <p>{t('Recorded booking requests in this cohort','此群組已記錄的預訂請求')} {weekly.bookingRequests}</p>}
        {weekly && rates ?
          <Breakdown heading="h3" title={weeklyTitle} labels={[...labels,t('Conversion rate','轉換率')]} empty={empty}
            note={<p>{t('Each included flow started at least seven days before the report end.', '每個納入的流程均於報告結束前至少七天開始。')}
              {' '}{t('Report end (UTC)','報告結束日（UTC）')} <time>{weekly.to}</time></p>}
            rows={weekly.stages.map(({stage,flows}) => {
              const rate = rates[stage];
              const base = journeyRateBase[stage];
              return {key:stage,cells:[stages[stage],flows,rate !== null && base ?
                <>{percent.format(rate)} <small className={styles.rateBase}>{t('of','佔')}{' '}{stages[base]}</small></> : missing]};
            })}/>
          : <section className={styles.card}><h3>{weeklyTitle}</h3><p role="status">{unavailable}</p></section>}
        {weekly && (weekly.shelves.length ?
          <Breakdown heading="h3" title={weeklyShelfTitle}
            labels={[t('City','城市'),t('Locale','語言地區'),t('Observed shelves','已觀察列表'),t('Empty','空白'),t('Empty rate','空白比率')]}
            rows={weekly.shelves.map(({cityId,locale,observations,empty})=>({
              key:cityId+'|'+locale,cells:[cityId,locale,observations,empty,percent.format(empty/observations)],
            }))} empty={empty}/>
          : <section className={styles.card}><h3>{weeklyShelfTitle}</h3><p role="status">{unavailable}</p></section>)}
        {monthly ? <>
          <Breakdown heading="h3" title={monthlyTitle} labels={[labels[0],t('Events','事件次數')]} empty={empty}
            note={<p>{t('Incomplete 28-day lookahead. Conversion rates are unavailable.', '28 天觀察期尚未完成，暫無轉換率。')}
              {' '}<time>{monthly.from}</time> → <time>{monthly.to}</time> UTC</p>}
            rows={monthly.stages.map(({stage,flows}) => [stages[stage],flows])}/>
          <Breakdown heading="h3" title={t('By source','按來源')} labels={monthlyLabels} empty={empty}
            rows={breakdownRows(monthly.bySource,row => row.source,row => sourceLabel(row.source,t))}/>
          <Breakdown heading="h3" title={t('By public surface','按公開頁面類型')} labels={monthlyLabels} empty={empty}
            rows={breakdownRows(monthly.bySurface,row => row.surface,row => surfaces[row.surface])}/>
          <Breakdown heading="h3" title={t('By locale','按語言地區')} labels={monthlyLabels} empty={empty}
            rows={breakdownRows(monthly.byLocale,row => row.locale,row => row.locale)}/>
          <Breakdown heading="h3" title={t('By destination city','按目的地城市')} labels={monthlyLabels} empty={empty}
            rows={breakdownRows(monthly.byCity,row=>row.cityId,row=>row.cityId)}/>
          <Breakdown heading="h3" title={monthlyShelfTitle} empty={empty}
            labels={[t('City','城市'),t('Locale','語言地區'),t('Observed shelves','已觀察列表'),t('Empty','空白')]}
            rows={monthly.shelves.map(({cityId,locale,observations,empty})=>({
              key:cityId+'|'+locale,cells:[cityId,locale,observations,empty],
            }))}/>
          <Breakdown heading="h3" title={t('By city page','按城市頁')} labels={monthlyLabels} empty={empty}
            rows={breakdownRows(monthly.byContent.filter(row => row.surface === 'city'),contentKey,publicContent)}/>
          <Breakdown heading="h3" title={t('By place page or travel answer','按景點頁或旅遊解答')} labels={monthlyLabels} empty={empty}
            rows={breakdownRows(monthly.byContent.filter(row => row.surface !== 'city'),contentKey,publicContent)}/>
          <Breakdown heading="h3" title={t('Top matching guides','熱門相符攻略')} empty={empty}
            labels={[t('Guide','攻略'),t('Opens','開啟'),t('Bookmarks','收藏'),t('Booking requests','預訂請求')]}
            rows={monthly.topGuides.map(({guideId,opens,bookmarks,bookingRequests}) => ({
              key:guideId,cells:[<a key={guideId} href={'/' + locale + '/g/' + guideId}>{guideId}</a>,opens,bookmarks,bookingRequests],
            }))}/>
        </> : <section className={styles.card}><h3>{monthlyTitle}</h3><p role="status">{unavailable}</p></section>}
      </>}
    </>;
  }

  return <section className={styles.stack} aria-labelledby="trip-intent-heading">
    <div className={styles.section}>
      <h2 id="trip-intent-heading">{t('Trip-intent funnel','行程意向漏斗')}</h2>
      <p>{t('Consent coverage unknown.', '同意追蹤的覆蓋率不明。')}</p>
    </div>
    {content}
  </section>;
}
