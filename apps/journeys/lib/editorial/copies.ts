import {readReleases} from '../newsroom/visibility.ts';
import index from './copy-index.json' with {type:'json'};
import {authoredLanguage} from '../seo/public-language.ts';
import {heldArticle} from '../agent-connect/references.ts';
import {bundledIndex, type Reading} from './archive.ts';

type Env = Record<string,string|undefined>;
const manifest: Record<string, Record<string,number>> = index;

// Keys contain the category so an updated publisher URL never reuses an old copy.
export function copyId(locale: string, id: string): number | null {
  const edition = authoredLanguage(locale);
  if (!edition || !Object.hasOwn(manifest, edition) || !Object.hasOwn(manifest[edition],id)) return null;
  const n = manifest[edition][id];
  return Number.isSafeInteger(n) && n > 0 && n !== heldArticle.id ? n : null;
}

const release = new Map<string, Map<string,Reading>>();
export function nativePath(row: Reading, env: Env = process.env) {
  if (row.newsroom && readReleases(env))return '/'+row.locale+'/articles/'+row.id;
  if (env.KINNSO_NATIVE_ARTICLES_ENABLED !== 'true' || !copyId(row.locale, row.id)) return null;
  // A changed feed row must go to the source until its new body passes review.
  let titles = release.get(row.locale);
  if (!titles) {
    titles = new Map(bundledIndex(row.locale).map(({reading}) => [reading.id, reading]));
    release.set(row.locale, titles);
  }
  const original=titles.get(row.id);
  if (!original || original.url!==row.url || original.title!==row.title || original.date!==row.date) return null;
  return '/' + row.locale + '/articles/' + row.id;
}

export function readingLink(row: Reading, env: Env = process.env) {
  return nativePath(row,env) ?? row.url;
}
