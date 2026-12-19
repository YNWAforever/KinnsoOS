import 'server-only';
import type { ReactNode } from 'react';
import type { StarterCoverageRoute } from '../../../lib/studio/starter-coverage';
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

export async function readStarterCoverageRoutes(): Promise<StarterCoverageRoute[] | undefined> {
  const grouped = await readStarterGroups();
  return grouped?.flat().map(({ key, locale, route, stops }) => ({
    key, locale, route, city: stops[0].city,
    stops: stops.map(({ id, title }) => ({ placeId: id, title })),
  }));
}

export async function renderStarterShelf(locale: 'en' | 'zh-HK'): Promise<ReactNode> {
  const grouped = await readStarterGroups();
  if (!grouped?.some(items => items.length)) return;

  const { heading, note, action } = copy[locale];
  return <section className={`k-page ${styles.shelf}`} lang={contentLanguage(locale)} aria-labelledby="starter-shelf-heading">
    <h2 id="starter-shelf-heading">{heading}</h2>
    <p>{note}</p>
    {grouped.map((items, index) => {
      if (!items.length) return null;
      return <ul key={groups[index][0]} className={styles.group} role="list">
        {items.map(({ key, locale: language, route, stops, article, href }) => {
          const id = `starter-${key}-${language}`;
          const label = languageLabels[language];
          return <li key={editionId(key, language)}>
            <article className={styles.card} lang={contentLanguage(language)}>
              <p id={id + '-language'} className={styles.language}>{label}</p>
              <h3 id={id + '-title'}>{route}</h3>
              <ol>{stops.map((stop, position) => <li key={position}>{stop.title}</li>)}</ol>
              <a className={styles.source} href={article.url}>{article.title}</a>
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
