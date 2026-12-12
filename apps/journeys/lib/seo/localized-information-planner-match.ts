import type { PublicLanguage } from './public-language.ts';

export type PlannerGuide = {
  id: string; title: string; summary: string; city: string; aliases: string[]; originalTitle?: string;
};
export type PlannerCatalogue = { available: boolean; guides: PlannerGuide[] };

export const normalizePlannerText = (text: string) => text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');

const stopWords = new Set((
  'what where when which can could should how do does is are you me my we us would please recommend recommended recommendations ' +
  'plan trip travel guide guides visit see find look one day days and or the for with some about from there any near want ' +
  'in to at of on an as will like suggest suggestions places place things popular going go itinerary tell spend ' +
  'ため です ます おすすめ 旅行 ガイド 教え ください どこ 行く たい する あり ある でき どんな できる について ' +
  '추천 추천해 추천해주세요 여행 여행지 가이드 알려 주세요 어디 어떤 싶어요 있는 좋은 있나요 할까요 ' +
  'ช่วย แนะนำ อยาก ไป เที่ยว ที่ ไหน ได้ ไหม มี อะไร ฉัน เรา คู่มือ เดินทาง ขอ หน่อย ใน บ้าง ทำ อยากได้ ' +
  '请 請 請問 请问 想 可以 什么 什麼 哪些 哪里 哪裡 如何 有什么 有什麼 推荐 推薦 行程 攻略 指南 旅游 旅遊 旅行 有 個 的 我 我想 想要'
).split(/\s+/u));

function keywords(question: string, locale: PublicLanguage): string[] {
  const words = new Intl.Segmenter(locale, { granularity: 'word' }).segment(question);
  const selected = new Set<string>();
  for (const { isWordLike, segment } of words) {
    if (!isWordLike || stopWords.has(segment) || /^\p{N}+$/u.test(segment)) continue;
    if (segment.length > 1 || /\p{Script=Han}/u.test(segment)) selected.add(segment);
  }
  return [...selected];
}

function mentions(text: string, term: string): boolean {
  if (!term) return false;
  if (/^[\p{Script=Latin}\p{N} -]+$/u.test(term)) {
    const words = (value: string) => ' ' + value.replace(/[^\p{Script=Latin}\p{N}]+/gu, ' ').trim() + ' ';
    return words(text).includes(words(term));
  }
  // A place name can be followed immediately by a particle or another word.
  return text.includes(term);
}

export function matchPlannerGuides(question: string, locale: PublicLanguage, guides: PlannerGuide[]) {
  const normalized = normalizePlannerText(question);
  if (!normalized || normalized.length > 200) return { guides: [], destinationMatch: false };
  const terms = keywords(normalized, locale);
  const ranked = guides.map(guide => {
    const cityMatch = guide.aliases.some(alias => mentions(normalized, normalizePlannerText(alias)));
    const title = normalizePlannerText([guide.title, guide.originalTitle].join(' '));
    const summary = normalizePlannerText(guide.summary);
    const rank = terms.reduce((score, term) => score + (mentions(title, term) ? 2 : 0) + (mentions(summary, term) ? 1 : 0), 0);
    return { guide, cityMatch, rank };
  });
  const destinationMatch = ranked.some(item => item.cityMatch);
  const matches = ranked.filter(item => destinationMatch ? item.cityMatch : item.rank > 0);
  matches.sort((a, b) => b.rank - a.rank);
  return { guides: matches.slice(0, 3).map(item => item.guide), destinationMatch };
}