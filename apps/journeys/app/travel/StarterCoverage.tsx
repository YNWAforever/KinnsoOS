'use client';

import type { DraftPayload } from '../../lib/creators/contracts';
import { contentLanguage } from '../../lib/seo/public-language';
import { draftPlaceIds, reviewedStarterCoverage, type StarterCoverageRoute } from '../../lib/studio/starter-coverage';
import { useApp } from './ui';
import styles from './starter-coverage.module.css';

export function StarterCoverage({ routes, payload }: {
  routes?: readonly StarterCoverageRoute[];
  payload: DraftPayload;
}) {
  const { t } = useApp();
  if (!routes) return null;

  const covered = reviewedStarterCoverage(routes, payload);
  return <section className={styles.panel} aria-labelledby="starter-coverage-heading">
    <h2 id="starter-coverage-heading">{t('Reviewed starter coverage', '已核對起步路線涵蓋')}</h2>
    <p>{t('This private comparison does not change your guide or publication readiness.',
      '此私人比較不會改動你的攻略或影響發布準備狀態。')}</p>
    {covered.length ? <ul>
      {covered.map(({ route, coveredStopCount, totalStopCount }) =>
        <li key={route.key + ':' + route.locale}>
          <span lang={contentLanguage(route.locale)}>{route.route}</span>
          <strong>{t(
            coveredStopCount + ' of ' + totalStopCount + ' stops',
            '涵蓋 ' + coveredStopCount + ' / ' + totalStopCount + ' 個站點',
          )}</strong>
        </li>)}
    </ul> : <p>{draftPlaceIds(payload).size
      ? t('None of your Places match a reviewed starter yet. Browse the Places library for more ideas.',
        '你的地點暫未與已核對的起步路線重疊。可到地點庫尋找靈感。')
      : t('Add Places to your stops to see coverage.', '在站點加入地點即可查看涵蓋情況。')}</p>}
  </section>;
}
