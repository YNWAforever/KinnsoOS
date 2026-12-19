'use client';

import Link from 'next/link';
import { isValidPublicCreatorHandle } from '../../lib/seo/public-creator-handle';
import { uuid } from '../../lib/api/validation';
import type { DraftPayload } from '../../lib/creators/contracts';
import { contentLanguage } from '../../lib/seo/public-language';
import { draftPlaceIds, reviewedStarterCoverage, type StarterCoverageRoute } from '../../lib/studio/starter-coverage';
import { starterSupplyCopy, type StarterPublishedCoverage } from '../../lib/studio/starter-supply';
import { parseGuideMatchPlaceIds } from '../../lib/trips/match-place-ids';
import { useApp } from './ui';
import styles from './starter-coverage.module.css';

function validatedCoverage(route: StarterCoverageRoute): StarterPublishedCoverage | undefined {
  const value = route.publishedCoverage;
  if (value === undefined) return undefined;
  const unavailable = { status: 'unavailable' } as const;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return unavailable;
  if (value.status === 'unavailable') return value;

  const { matchedStopCount, totalStopCount } = value;
  const reviewedPlaceIds = parseGuideMatchPlaceIds(route.stops.map(stop => stop.placeId));
  if (!reviewedPlaceIds?.length || totalStopCount !== reviewedPlaceIds.length ||
      !Number.isSafeInteger(matchedStopCount)) return unavailable;
  if (value.status === 'uncovered') return matchedStopCount === 0 ? value : unavailable;
  if (value.status !== 'partial' && value.status !== 'covered') return unavailable;
  if (matchedStopCount < 1 || matchedStopCount > totalStopCount ||
      (value.status === 'covered') !== (matchedStopCount === totalStopCount)) return unavailable;

  const { guide } = value;
  if (!guide || typeof guide !== 'object' || Array.isArray(guide) || !uuid(guide.id) ||
      typeof guide.title !== 'string' || !guide.title.trim() ||
      !isValidPublicCreatorHandle(guide.creatorHandle)) return unavailable;
  return value;
}

export function StarterCoverage({ routes, payload }: {
  routes?: readonly StarterCoverageRoute[];
  payload: DraftPayload;
}) {
  const { locale, href, t } = useApp();
  if (!routes) return null;

  const copy = starterSupplyCopy[locale];
  const covered = reviewedStarterCoverage(routes, payload);
  return <section className={styles.panel} aria-labelledby="starter-coverage-heading">
    <h2 id="starter-coverage-heading">{t('Reviewed starter coverage', '已核對起步路線涵蓋')}</h2>
    <p>{t('This private comparison does not change your guide or publication readiness.',
      '此私人比較不會改動你的攻略或影響發布準備狀態。')}</p>
    {covered.length ? <ul>
      {covered.map(({ route, coveredStopCount, totalStopCount }) => {
        const coverage = validatedCoverage(route);
        return <li key={route.key + ':' + route.locale}>
          <span lang={contentLanguage(route.locale)}>{route.route}</span>
          <strong>{t(
            coveredStopCount + ' of ' + totalStopCount + ' stops',
            '涵蓋 ' + coveredStopCount + ' / ' + totalStopCount + ' 個站點',
          )}</strong>
          {coverage && <div>
            <div>{copy.status(coverage)}</div>
            {(coverage.status === 'partial' || coverage.status === 'covered') && <div className={styles.guide}>
              <span lang="">{coverage.guide.title}</span>
              <span lang="">{'@' + coverage.guide.creatorHandle}</span>
              <Link href={href('g/' + coverage.guide.id)} prefetch={false}
                aria-label={copy.guideLabel(coverage.guide.title)}>{copy.viewGuide}</Link>
            </div>}
          </div>}
        </li>;
      })}
    </ul> : <p>{draftPlaceIds(payload).size
      ? t('None of your Places match a reviewed starter yet. Browse the Places library for more ideas.',
        '你的地點暫未與已核對的起步路線重疊。可到地點庫尋找靈感。')
      : t('Add Places to your stops to see coverage.', '在站點加入地點即可查看涵蓋情況。')}</p>}
  </section>;
}
