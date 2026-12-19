import { isValidPublicCreatorHandle } from '../seo/public-creator-handle.ts';
import { uuid } from '../api/validation.ts';
import { parseGuideMatchPlaceIds } from '../trips/match-place-ids.ts';

export type StarterPublishedGuide = {
  id: string;
  title: string;
  creatorHandle: string;
};

export type StarterPublishedCoverage =
  | { status: 'uncovered'; matchedStopCount: 0; totalStopCount: number }
  | { status: 'partial' | 'covered'; matchedStopCount: number; totalStopCount: number; guide: StarterPublishedGuide }
  | { status: 'unavailable' };

export function classifyStarterPublishedCoverage(
  stopPlaceIds: readonly string[],
  guide: (StarterPublishedGuide & { matchedPlaceIds: readonly string[] }) | null,
): StarterPublishedCoverage {
  const stops = parseGuideMatchPlaceIds(stopPlaceIds);
  if (!stops?.length) return { status: 'unavailable' };

  const totalStopCount = stops.length;
  if (guide === null) return { status: 'uncovered', matchedStopCount: 0, totalStopCount };

  if (!guide || !uuid(guide.id) || typeof guide.title !== 'string' || !guide.title.trim() ||
      !isValidPublicCreatorHandle(guide.creatorHandle)) {
    return { status: 'unavailable' };
  }

  const matched = parseGuideMatchPlaceIds(guide.matchedPlaceIds);
  const stopSet = new Set(stops);
  if (!matched?.length || matched.some(id => !stopSet.has(id))) return { status: 'unavailable' };

  const matchedStopCount = matched.length;
  return {
    status: matchedStopCount === totalStopCount ? 'covered' : 'partial',
    matchedStopCount,
    totalStopCount,
    guide: { id: guide.id, title: guide.title, creatorHandle: guide.creatorHandle },
  };
}

const coverageOrder: Record<StarterPublishedCoverage['status'], number> = {
  uncovered: 0, partial: 1, covered: 2, unavailable: 3,
};

export function sortStarterSupply<T extends { publishedCoverage: StarterPublishedCoverage }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) =>
    coverageOrder[left.publishedCoverage.status] - coverageOrder[right.publishedCoverage.status]);
}

export const starterSupplyCopy: Record<'en' | 'zh-HK', {
  coverageNote: string;
  shelfUnavailable: string;
  viewGuide: string;
  status: (coverage: StarterPublishedCoverage) => string;
  guideLabel: (title: string) => string;
}> = {
  en: {
    coverageNote: 'Published coverage reflects current eligible public guides and does not measure demand.',
    shelfUnavailable: 'Published guide coverage is temporarily unavailable. You can still start a private guide from any reviewed route.',
    viewGuide: 'View published guide',
    status: coverage => {
      switch (coverage.status) {
        case 'uncovered': return 'No eligible published guide yet';
        case 'partial': return `Best eligible guide covers ${coverage.matchedStopCount} of ${coverage.totalStopCount} reviewed stops`;
        case 'covered': return `Eligible published guide covers all ${coverage.totalStopCount} reviewed stops`;
        case 'unavailable': return 'Published guide coverage could not be checked';
      }
    },
    guideLabel: title => 'View published guide: ' + title,
  },
  'zh-HK': {
    coverageNote: '已發布涵蓋情況反映目前符合資格的公開攻略，並不代表需求。',
    shelfUnavailable: '已發布攻略涵蓋情況暫時未能核對。你仍可從任何已核對路線建立私人攻略。',
    viewGuide: '查看已發布攻略',
    status: coverage => {
      switch (coverage.status) {
        case 'uncovered': return '暫未有符合資格的已發布攻略';
        case 'partial': return `最符合的已發布攻略涵蓋 ${coverage.totalStopCount} 個已核對站點中的 ${coverage.matchedStopCount} 個`;
        case 'covered': return `已發布攻略涵蓋全部 ${coverage.totalStopCount} 個已核對站點`;
        case 'unavailable': return '暫時未能核對已發布攻略涵蓋情況';
      }
    },
    guideLabel: title => '查看已發布攻略：' + title,
  },
};
