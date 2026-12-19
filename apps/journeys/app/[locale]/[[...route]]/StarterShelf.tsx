import 'server-only';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { StarterCoverageRoute } from '../../../lib/studio/starter-coverage';
import { sortStarterSupply, starterSupplyCopy, type StarterPublishedCoverage } from '../../../lib/studio/starter-supply';
import { publicGuideCoverageLookup, readStarterPublishedCoverage, starterSupplyId,
  type StarterSupplyLookup } from '../../../lib/studio/starter-supply.server';
import recipes from '../../../lib/editorial/starters.json';
import { readStarterInventory } from '../../../lib/editorial/starters';
import { contentLanguage } from '../../../lib/seo/public-language';
import styles from './starter-shelf.module.css';

const copy = {
  en: {
    heading: 'Reviewed starter routes',
    note: 'Choose a reviewed route to open a private Studio draft. Route titles and stop names stay in their original language. Studio currently opens in English and Hong Kong Chinese.',
    action: 'Use this route',
  },
  'zh-HK': {
    heading: '已核對的起步路線',
    note: '選擇已核對的路線以開啟私人 Studio 草稿。路線及景點名稱保留原文。Studio 目前以英文及香港中文提供。',
    action: '使用這條路線',
  },
};

const languageLabels = {
  ja: '日本語',
  en: 'English',
  'zh-tw': '繁體中文（台灣）',
  'zh-HK': '繁體中文（香港）',
};
const groups = [['ja'], ['en'], ['zh-tw', 'zh-HK']] as const;
const editionId = (key: string, locale: string) => `${key}:${locale}`;

async function readStarterGroups() {
  const inventories = await Promise.all(groups.flat().map(language => readStarterInventory(language)));
  if (inventories.some(inventory => inventory.status === 'unavailable')) return;

  const byEdition = new Map(inventories.flatMap(inventory => inventory.items)
    .map(item => [editionId(item.key, item.locale), item]));
  return groups.map(group => recipes.flatMap(recipe => {
    const locale = group.find(language => language === recipe.locale);
    if (!locale) return [];
    const item = byEdition.get(editionId(recipe.key, locale));
    return item ? [{ ...item, locale }] : [];
  }));
}

async function attachPublishedCoverage(
  grouped: NonNullable<Awaited<ReturnType<typeof readStarterGroups>>>,
  lookup?: StarterSupplyLookup,
) {
  const routes = grouped.flat().map(({ key, locale, stops }) => ({
    key, locale, placeIds: stops.map(stop => stop.id),
  }));
  let coverage: ReadonlyMap<string, StarterPublishedCoverage> = new Map();
  if (routes.length) {
    try {
      coverage = await readStarterPublishedCoverage(routes, lookup ?? publicGuideCoverageLookup());
    } catch {
      // An unexpected supply failure must leave every validated starter usable.
    }
  }
  return grouped.map(items => items.map(item => ({
    ...item,
    publishedCoverage: coverage.get(starterSupplyId(item.key, item.locale)) ?? { status: 'unavailable' as const },
  })));
}

export async function readStarterCoverageRoutes(lookup?: StarterSupplyLookup): Promise<StarterCoverageRoute[] | undefined> {
  const grouped = await readStarterGroups();
  if (!grouped) return;
  const withCoverage = await attachPublishedCoverage(grouped, lookup);
  return withCoverage.flat().map(({ key, locale, route, stops, publishedCoverage }) => ({
    key, locale, route, city: stops[0].city,
    stops: stops.map(({ id, title }) => ({ placeId: id, title })),
    publishedCoverage,
  }));
}

export async function renderStarterShelf(locale: 'en' | 'zh-HK', lookup?: StarterSupplyLookup): Promise<ReactNode> {
  const grouped = await readStarterGroups();
  if (!grouped?.some(items => items.length)) return;

  const withCoverage = await attachPublishedCoverage(grouped, lookup);
  const allUnavailable = withCoverage.flat().every(item => item.publishedCoverage.status === 'unavailable');
  const { heading, note, action } = copy[locale];
  const supply = starterSupplyCopy[locale];
  return <section className={`k-page ${styles.shelf}`} lang={contentLanguage(locale)} aria-labelledby="starter-shelf-heading">
    <h2 id="starter-shelf-heading">{heading}</h2>
    <p>{note}</p>
    <p>{supply.coverageNote}</p>
    {allUnavailable && <p className={styles.notice}>{supply.shelfUnavailable}</p>}
    {withCoverage.map((items, index) => {
      if (!items.length) return null;
      return <ul key={groups[index][0]} className={styles.group} role="list">
        {(allUnavailable ? items : sortStarterSupply(items)).map(({ key, locale: language, route, stops, article, href, publishedCoverage }) => {
          const id = `starter-${key}-${language}`;
          const label = languageLabels[language];
          return <li key={editionId(key, language)}>
            <article className={styles.card} lang={contentLanguage(language)}>
              <p id={id + '-language'} className={styles.language}>{label}</p>
              <h3 id={id + '-title'}>{route}</h3>
              <ol>{stops.map((stop, position) => <li key={position}>{stop.title}</li>)}</ol>
              <a className={styles.source} href={article.url}>{article.title}</a>
              {!allUnavailable && <p className={styles.status} lang={contentLanguage(locale)}>{supply.status(publishedCoverage)}</p>}
              {(publishedCoverage.status === 'partial' || publishedCoverage.status === 'covered') &&
                <div className={styles.guide}>
                  <p lang="">{publishedCoverage.guide.title}</p>
                  <p lang="">@{publishedCoverage.guide.creatorHandle}</p>
                  <Link className={styles.source} href={'/' + locale + '/g/' + publishedCoverage.guide.id}
                    lang={contentLanguage(locale)} aria-label={supply.guideLabel(publishedCoverage.guide.title)}>{supply.viewGuide}</Link>
                </div>}
              <a className={`k-btn ${styles.action}`} href={href} lang={contentLanguage(locale)}
                aria-labelledby={`${id}-action ${id}-title ${id}-language`}>
                <span id={id + '-action'}>{action}</span>
              </a>
            </article>
          </li>;
        })}
      </ul>;
    })}
  </section>;
}
