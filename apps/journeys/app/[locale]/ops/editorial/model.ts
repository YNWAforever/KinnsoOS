import type {Brief, Detail, Draft, Edition, Key, Photo} from '../../../../lib/newsroom/contracts';
import type {PublicLanguage} from '../../../../lib/seo/public-language';

export type UiLocale = 'en' | 'zh-HK';
export type T = (en: string, zh: string) => string;
export const translator = (locale: UiLocale): T => (en, zh) => locale === 'en' ? en : zh;
export const languages: Record<PublicLanguage, string> = {
  en: 'English', 'zh-HK': '繁體中文（香港）', 'zh-tw': '繁體中文（台灣）',
  'zh-cn': '简体中文', ja: '日本語', ko: '한국어', th: 'ไทย',
};
export const categories = (t: T) => ({
  destinations: t('Destinations', '目的地'), shopping: t('Shopping', '購物'), dining: t('Dining', '美食'),
});
export const states = (t: T): Record<Brief['state'], string> => ({
  imported: t('Original', '原文'), draft: t('Draft', '草稿'), review: t('In review', '待審核'),
  published: t('Published', '已發佈'), withdrawn: t('Withdrawn', '已下架'),
});
export const limits = {title: 310, description: 500, author: 256, body: 150000, alt: 300};
export type Field = keyof typeof limits;
export const fieldNames = (t: T) => ({
  title: t('Title', '標題'), description: t('Description', '摘要'), author: t('Author', '作者'),
  body: t('Article body', '內文'), alt: t('Alternative text', '替代文字'),
});

export function validSlug(slug: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,115}$/.test(slug) &&
    !slug.toLowerCase().includes('tips-travel-taiwan-taipei-101-info');
}
export function deepLink({locale, slug, category}: Record<string, unknown>): Key | null {
  if (typeof locale !== 'string' || !Object.hasOwn(languages, locale) ||
      typeof slug !== 'string' || !validSlug(slug) ||
      (category !== 'destinations' && category !== 'shopping' && category !== 'dining')) return null;
  return {locale: locale as PublicLanguage, slug, category};
}
export function identity({category, slug, locale}: Key): Key {
  return {category, slug, locale};
}
export function keyQuery(key: Key) {
  return new URLSearchParams({...identity(key)}).toString();
}
export type Article = {
  detail: Detail;
  draft: Draft;
  photo: Photo | null;
  source?: Edition;
  fresh: boolean;
};

export function article(detail: Detail, source?: Edition): Article {
  return {detail, draft: detail.edition.draft, photo: detail.photo, source, fresh: false};
}
export function blank(locale: PublicLanguage, source?: Edition, available: PublicLanguage[] = []): Article {
  const draft: Draft = {title: '', description: '', author: '', body: '', photoId: null, alt: ''};
  const edition: Edition = {
    locale, category: source?.category ?? 'destinations', slug: source?.slug ?? '',
    revision: 0, live: false, imported: false, updatedAt: null, state: 'draft', draft,
  };
  return {...article({edition, languages: available, history: [], photo: null}, source), fresh: !source};
}

export function edited({detail: {edition}, fresh, draft}: Article) {
  return (fresh && (!!edition.slug || edition.category !== 'destinations')) ||
    (Object.keys(draft) as (keyof Draft)[]).some(k => draft[k] !== edition.draft[k]);
}
export function changedOriginal({detail: {edition}, draft}: Article) {
  return edition.imported && draft.body !== edition.draft.body;
}
export function requiredFields(draft: Draft) {
  return (Object.keys(limits) as Field[]).filter(k => (k !== 'alt' || draft.photoId) && !draft[k].trim());
}
export function tooLong(draft: Draft) {
  return (Object.keys(limits) as Field[]).find(k => draft[k].length > limits[k] && Array.from(draft[k]).length > limits[k]);
}
export function canReview(doc: Article) {
  return !edited(doc) && doc.detail.edition.revision > 0 && doc.detail.edition.state === 'draft' &&
    !requiredFields(doc.draft).length && !tooLong(doc.draft) && !doc.photo?.retired;
}
export type Action = 'save' | 'review' | 'publish' | 'withdraw' | 'restore';

export function writePayload(doc: Article, action: Action, fromRevision?: number) {
  const {edition} = doc.detail;
  const base = {action, ...identity(edition), revision: edition.revision};
  if (action === 'save') return {...base, draft: doc.draft};
  if (action === 'restore') return {...base, fromRevision};
  if (action === 'publish' || action === 'withdraw') return {...base, confirm: true};
  return base;
}

export function formatDate(value: string, locale: UiLocale) {
  return new Date(value).toLocaleString(locale, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});
}
