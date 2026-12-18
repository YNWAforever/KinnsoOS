import 'server-only';
import type { ReactNode } from 'react';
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

export async function renderStarterShelf(locale: 'en' | 'zh-HK'): Promise<ReactNode> {
  const inventories = await Promise.all(groups.flat().map(language => readStarterInventory(language)));
  if (inventories.some(inventory => inventory.status === 'unavailable')) return;

  const byEdition = new Map(inventories.flatMap(inventory => inventory.items)
    .map(item => [editionId(item.key, item.locale), item]));
  const ordered = recipes.flatMap(recipe => {
    const item = byEdition.get(editionId(recipe.key, recipe.locale));
    return item ? [item] : [];
  });
  if (!ordered.length) return;

  const { heading, note, action } = copy[locale];
  return <section className={`k-page ${styles.shelf}`} lang={contentLanguage(locale)} aria-labelledby="starter-shelf-heading">
    <h2 id="starter-shelf-heading">{heading}</h2>
    <p>{note}</p>
    {groups.map(group => {
      const items = ordered.filter(item => group.some(language => language === item.locale));
      if (!items.length) return null;
      return <ul key={group[0]} className={styles.group} role="list">
        {items.map(({ key, locale: language, route, stops, article, href }) => {
          const id = `starter-${key}-${language}`;
          const label = languageLabels[language as keyof typeof languageLabels];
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
