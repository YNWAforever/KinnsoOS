import {publicAccountLanguage, type PublicLanguage} from '../../../lib/seo/public-language';
import {renderArticleRoutes} from '../places/ArticleRoutes';
import {archiveRows, cityPath, detailPath, directory} from '../places/discovery';
import {discoveryCopy} from '../places/discovery-copy';
import {labels} from '../places/labels';
import {Icon} from '../places/presentation';
import places from '../places/places.module.css';
import styles from './native-article.module.css';

export async function ArticleSuggestions({locale, source}: {locale: PublicLanguage; source: string}) {
  const rows = await archiveRows(locale);
  const reading = rows.find(row => row.locale === locale && row.url === source);
  if (!reading?.cityIds.length) return null;

  // A curated route already includes the two verified places and a private draft link.
  const route = await renderArticleRoutes({locale, articles: [reading]});
  if (route) return <div className={places.places + ' ' + styles.suggestions}>{route}</div>;

  const [cityId] = reading.cityIds;
  const active = await directory(locale, cityId);
  if (!active?.length) return null;
  const text = labels[locale];
  const editor = '/' + publicAccountLanguage(locale) + '/studio/guides/new?place=';
  const distinct = new Map<string, typeof active[number]>();
  for (const place of active) {
    if (!distinct.has(place.title)) distinct.set(place.title, place);
    if (distinct.size === 3) break;
  }

  return <section className={styles.suggestions} aria-labelledby="article-places">
    <h2 id="article-places">
      <a href={'/' + locale + cityPath(cityId)}>
        {discoveryCopy[locale].collection(active[0].city)}<Icon name="next"/>
      </a>
    </h2>
    <ul className={styles.stops}>
      {Array.from(distinct.values(), place => <li key={place.id}>
        <a href={detailPath(locale, place)}>
          <Icon name={place.category}/><bdi lang={place.language}>{place.title}</bdi>
        </a>
        <a href={editor + encodeURIComponent(place.id)} aria-describedby="article-account"
          aria-label={text.guide + ' · ' + place.title}>
          <Icon name="book"/>{text.guide}
        </a>
      </li>)}
    </ul>
    <p id="article-account">{text.account}</p>
  </section>;
}
