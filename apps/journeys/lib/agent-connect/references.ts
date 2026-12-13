import reviewedAliases from '../editorial/article-aliases.json' with {type:'json'};
import { PUBLIC_ORIGIN, publicUrl } from '../seo/migration-policy.ts';
import { authoredLanguage } from '../seo/public-language.ts';

export const heldArticle = { id: 387, slug: 'tips-travel-taiwan-taipei-101-info' };

// Initial editorial snapshot verified against the owner's 2026-12-12 public URL,
// source ID and locale checks. Recheck each source before renewing the snapshot.
export const reviewExpiresAt = '2027-01-12T00:00:00Z';
const reviewedHolds = ['387'];

export function withdrawalHolds(value: string | undefined): ReadonlySet<string> {
  if (value === undefined) return new Set(reviewedHolds);
  if (value.length > 8192) throw new Error('invalid_withdrawal_holds');
  const entries: unknown = JSON.parse(value);
  if (!Array.isArray(entries) || entries.length > 100) throw new Error('invalid_withdrawal_holds');
  const holds = new Set(reviewedHolds);
  for (const entry of entries) {
    if (typeof entry !== 'string') throw new Error('invalid_withdrawal_holds');
    const match = /^([a-z0-9][a-z0-9-]{0,99})(?::([a-zA-Z-]+))?$/.exec(entry);
    const locale = match?.[2] ? authoredLanguage(match[2]) : null;
    if (!match || (match[2] && !locale) ||
        (!/^[1-9]\d*$/.test(match[1]) && !Object.values(places).some(([id]) => id === match[1]))) {
      throw new Error('invalid_withdrawal_holds');
    }
    holds.add(locale ? match[1] + ':' + locale : match[1]);
  }
  return holds;
}

// Shared by archive pages and both catalogue modes. Resolve locale aliases once.
export function archiveHolds(value: string | undefined): ReadonlySet<string> {
  if (value === undefined) return new Set();
  if (value.length > 8192) throw new Error('invalid_archive_holds');
  const entries: unknown = JSON.parse(value);
  if (!Array.isArray(entries) || entries.length > 100) throw new Error('invalid_archive_holds');
  const holds = new Set<string>();
  for (const entry of entries) {
    const parts = typeof entry==='string' && /^((?:destinations|shopping|dining)\/[A-Za-z0-9][A-Za-z0-9_-]{0,115})(?::([A-Za-z-]+))?$/.exec(entry);
    if (!parts) throw new Error('invalid_archive_holds');
    const language = parts[2] ? authoredLanguage(parts[2]) : null;
    if (parts[2] && !language) throw new Error('invalid_archive_holds');
    // Some listings and their canonical URLs use different categories.
    // Expand only reviewed aliases, preserving unrelated stories that share a slug.
    const key=parts[1].toLowerCase();
    holds.add(key+(language ? ':'+language : ''));
    const aliases:Record<string,Record<string,string>> = reviewedAliases;
    for (const [edition,map] of Object.entries(aliases)) {
      if (language && language !== edition) continue;
      if (Object.hasOwn(map,key)) holds.add(map[key]+':'+edition);
    }
  }
  return holds;
}

export function isReferenceHeld(holds: ReadonlySet<string>, id: number | string, locale: string) {
  const key=String(id).toLowerCase();
  return holds.has(key) || holds.has(key + ':' + locale);
}

const articles = {
  west: [1429, 'kj-tips-must-go-hong-kong-west-kowloon-cultural-district', 'hongKong', 'West Kowloon M+ Hong Kong Palace Museum 西九'],
  budget: [2585, 'cheap-things-to-do-taipei', 'taipei', 'Raohe Night Market Taipei Zoo Maokong Gondola 台北 臺北'],
  gondola: [584, 'kj-tips-info-taiwan-taipei-maokong-gondola', 'taipei', 'Maokong Gondola 台北 臺北 貓空'],
  maokong: [1571, 'tips-guide-taiwan-taipei-maokong-2d1n', 'taipei', 'Maokong Zhinan Temple Zhangshu Trail 台北 臺北 貓空'],
} as const;

const places = {
  mPlus: ['m-plus', 'west', 'M+ West Kowloon 西九'],
  palace: ['hong-kong-palace-museum', 'west', 'Hong Kong Palace Museum West Kowloon 西九'],
  harbour: ['west-kowloon-harbour-walk', 'west', 'West Kowloon harbour walk 西九'],
  raohe: ['raohe-night-market', 'budget', 'Raohe Night Market Taipei 台北 臺北'],
  zoo: ['taipei-zoo', 'budget', 'Taipei Zoo 台北 臺北'],
  riverside: ['taipei-riverside-cycling', 'budget', 'Taipei riverside cycling 台北 臺北'],
  cableCar: ['maokong-gondola', 'gondola', 'Taipei Maokong Gondola 台北 臺北 貓空'],
  temple: ['zhinan-temple', 'maokong', 'Taipei Zhinan Temple 台北 臺北 貓空'],
  trail: ['zhangshu-trail', 'maokong', 'Taipei Zhangshu Trail 台北 臺北 貓空'],
} as const;

type ArticleKey = keyof typeof articles;
type PlaceKey = keyof typeof places;
type Reading = readonly [title: string, summary: string];
type Locale = 'en' | 'zh-hk' | 'zh-tw' | 'zh-cn' | 'ja' | 'ko' | 'th';
type LocalizedReferences = Record<'hongKong' | 'taipei', string> & Record<ArticleKey | PlaceKey, Reading>;

// Original editorial descriptions. These establish the topic of each linked source.
const copy = {
  en: {
    hongKong: 'Hong Kong', taipei: 'Taipei',
    west: ['West Kowloon Cultural District', 'Explore West Kowloon through M+, the Hong Kong Palace Museum and a harbourfront walk.'],
    budget: ['Budget-friendly things to do in Taipei', 'Four ideas for Taipei include Raohe Night Market, Taipei Zoo, the Maokong Gondola and riverside cycling.'],
    gondola: ['Taipei Maokong Gondola', 'A Kinnso article about the Maokong Gondola in Taipei.'],
    maokong: ['Two days in Taipei’s Maokong', 'This Maokong itinerary includes Zhinan Temple and the Zhangshu Trail.'],
    mPlus: ['M+', 'A museum featured in the West Kowloon article.'],
    palace: ['Hong Kong Palace Museum', 'A museum featured in the West Kowloon article.'],
    harbour: ['West Kowloon harbourfront walk', 'A waterfront walk suggested in the West Kowloon article.'],
    raohe: ['Raohe Night Market', 'A stop suggested in the budget Taipei article.'],
    zoo: ['Taipei Zoo', 'A stop suggested in the budget Taipei article.'],
    riverside: ['Taipei riverside cycling', 'A cycling idea from the budget Taipei article.'],
    cableCar: ['Maokong Gondola', 'The cable car featured in Kinnso’s Maokong Gondola article.'],
    temple: ['Zhinan Temple', 'A stop in Kinnso’s Maokong itinerary.'],
    trail: ['Zhangshu Trail', 'A walking trail in Kinnso’s Maokong itinerary.'],
  },
  'zh-hk': {
    hongKong: '香港', taipei: '台北',
    west: ['香港西九文化區', '由 M+ 和香港故宮文化博物館認識西九，再到海濱散步。'],
    budget: ['台北平價遊玩好去處', '由饒河夜市、台北市立動物園、貓空纜車到河濱踩單車，挑幾個台北遊玩點子。'],
    gondola: ['台北貓空纜車', 'Kinnso 介紹台北貓空纜車的文章。'],
    maokong: ['台北貓空兩日一夜', '把指南宮和樟樹步道排入貓空行程。'],
    mPlus: ['M+', '西九文化區文章提到的博物館。'],
    palace: ['香港故宮文化博物館', '西九文化區文章提到的博物館。'],
    harbour: ['西九海濱散步', '西九文化區文章提出的散步點子。'],
    raohe: ['饒河夜市', '台北平價遊文章提到的夜市。'],
    zoo: ['台北市立動物園', '台北平價遊文章提到的景點。'],
    riverside: ['台北河濱踩單車', '台北平價遊文章提出的踩單車點子。'],
    cableCar: ['貓空纜車', 'Kinnso 貓空纜車文章介紹的纜車。'],
    temple: ['指南宮', 'Kinnso 貓空行程提到的景點。'],
    trail: ['樟樹步道', 'Kinnso 貓空行程提到的步道。'],
  },
  'zh-tw': {
    hongKong: '香港', taipei: '台北',
    west: ['香港西九文化區', '參觀 M+ 與香港故宮文化博物館，或沿著西九海濱散步。'],
    budget: ['台北平價旅遊提案', '從饒河夜市、台北市立動物園、貓空纜車到河濱騎單車，挑選適合的台北行程。'],
    gondola: ['台北貓空纜車', 'Kinnso 以台北貓空纜車為主題的文章。'],
    maokong: ['台北貓空兩天一夜', '把指南宮與樟樹步道排進貓空行程。'],
    mPlus: ['M+', '西九文化區文章介紹的博物館。'],
    palace: ['香港故宮文化博物館', '西九文化區文章介紹的博物館。'],
    harbour: ['西九海濱散步', '西九文化區文章提到的散步提案。'],
    raohe: ['饒河夜市', '台北平價旅遊文章提到的夜市。'],
    zoo: ['台北市立動物園', '台北平價旅遊文章提到的景點。'],
    riverside: ['台北河濱騎單車', '台北平價旅遊文章提到的單車活動。'],
    cableCar: ['貓空纜車', 'Kinnso 貓空纜車文章介紹的纜車。'],
    temple: ['指南宮', 'Kinnso 貓空行程提到的景點。'],
    trail: ['樟樹步道', 'Kinnso 貓空行程提到的步道。'],
  },
  'zh-cn': {
    hongKong: '香港', taipei: '台北',
    west: ['香港西九文化区', '参观 M+ 和香港故宫文化博物馆，或沿着西九海滨散步。'],
    budget: ['台北省钱游玩建议', '台北行程可考虑饶河夜市、台北市立动物园、猫空缆车和河滨骑行。'],
    gondola: ['台北猫空缆车', 'Kinnso 介绍台北猫空缆车的文章。'],
    maokong: ['台北猫空两天一夜', '这份猫空行程包括指南宫和樟树步道。'],
    mPlus: ['M+', '西九文化区文章介绍的博物馆。'],
    palace: ['香港故宫文化博物馆', '西九文化区文章介绍的博物馆。'],
    harbour: ['西九海滨散步', '西九文化区文章提到的散步建议。'],
    raohe: ['饶河夜市', '台北省钱游文章提到的夜市。'],
    zoo: ['台北市立动物园', '台北省钱游文章提到的景点。'],
    riverside: ['台北河滨骑行', '台北省钱游文章提到的骑行活动。'],
    cableCar: ['猫空缆车', 'Kinnso 猫空缆车文章介绍的缆车。'],
    temple: ['指南宫', 'Kinnso 猫空行程提到的景点。'],
    trail: ['樟树步道', 'Kinnso 猫空行程提到的步道。'],
  },
  ja: {
    hongKong: '香港', taipei: '台北',
    west: ['香港・西九文化区', 'M+と香港故宮文化博物館、海沿いの散策を通して西九文化区を楽しむ。'],
    budget: ['台北を手頃に楽しむ', '饒河街夜市、台北市立動物園、猫空ロープウェイ、川沿いのサイクリングを紹介。'],
    gondola: ['台北の猫空ロープウェイ', '台北の猫空ロープウェイを紹介するKinnsoの記事。'],
    maokong: ['台北・猫空の1泊2日', '指南宮と樟樹歩道を訪ねる猫空の旅程。'],
    mPlus: ['M+', '西九文化区の記事で紹介されている美術館。'],
    palace: ['香港故宮文化博物館', '西九文化区の記事で紹介されている博物館。'],
    harbour: ['西九の海辺散策', '西九文化区の記事で触れられている散策の案。'],
    raohe: ['饒河街夜市', '台北を手頃に楽しむ記事に登場する夜市。'],
    zoo: ['台北市立動物園', '台北を手頃に楽しむ記事で紹介されている動物園。'],
    riverside: ['台北の川沿いサイクリング', '台北を手頃に楽しむ記事で紹介されているサイクリング。'],
    cableCar: ['猫空ロープウェイ', 'Kinnsoの記事で紹介されているロープウェイ。'],
    temple: ['指南宮', 'Kinnsoの猫空の旅程に登場する寺院。'],
    trail: ['樟樹歩道', 'Kinnsoの猫空の旅程に登場する散策路。'],
  },
  ko: {
    hongKong: '홍콩', taipei: '타이베이',
    west: ['홍콩 서구룡 문화지구', 'M+와 홍콩 고궁문화박물관을 둘러보고 해안가를 산책하는 서구룡 여행 안내.'],
    budget: ['타이베이에서 부담 없이 즐길 거리', '라오허 야시장, 타이베이 동물원, 마오콩 곤돌라와 강변 자전거 타기를 소개한다.'],
    gondola: ['타이베이 마오콩 곤돌라', '타이베이의 마오콩 곤돌라를 소개하는 Kinnso 기사.'],
    maokong: ['타이베이 마오콩 1박 2일', '즈난궁과 장수 산책로가 포함된 마오콩 일정.'],
    mPlus: ['M+', '서구룡 문화지구 기사에 소개된 미술관.'],
    palace: ['홍콩 고궁문화박물관', '서구룡 문화지구 기사에 소개된 박물관.'],
    harbour: ['서구룡 해안가 산책', '서구룡 문화지구 기사에서 소개한 산책.'],
    raohe: ['라오허 야시장', '타이베이 여행 기사에 소개된 야시장.'],
    zoo: ['타이베이 동물원', '타이베이 여행 기사에 소개된 동물원.'],
    riverside: ['타이베이 강변 자전거 타기', '타이베이 여행 기사에서 제안하는 자전거 활동.'],
    cableCar: ['마오콩 곤돌라', 'Kinnso 기사에 소개된 케이블카.'],
    temple: ['즈난궁', 'Kinnso의 마오콩 일정에 나오는 사원.'],
    trail: ['장수 산책로', 'Kinnso의 마오콩 일정에 나오는 산책로.'],
  },
  th: {
    hongKong: 'ฮ่องกง', taipei: 'ไทเป',
    west: ['ย่านวัฒนธรรมเวสต์เกาลูน ฮ่องกง', 'เที่ยว M+ และพิพิธภัณฑ์พระราชวังฮ่องกง หรือเดินเล่นริมอ่าวในเวสต์เกาลูน'],
    budget: ['เที่ยวไทเปแบบประหยัด', 'รวมไอเดียเที่ยวตลาดกลางคืนเหราเหอ สวนสัตว์ไทเป กระเช้าเมาคง และปั่นจักรยานริมแม่น้ำ'],
    gondola: ['กระเช้าเมาคง ไทเป', 'บทความของ Kinnso เกี่ยวกับกระเช้าเมาคงในไทเป'],
    maokong: ['เที่ยวเมาคง ไทเป สองวันหนึ่งคืน', 'แผนเที่ยวเมาคงที่รวมวัดจื่อหนานและเส้นทางเดินจางซู่'],
    mPlus: ['M+', 'พิพิธภัณฑ์ที่กล่าวถึงในบทความย่านวัฒนธรรมเวสต์เกาลูน'],
    palace: ['พิพิธภัณฑ์พระราชวังฮ่องกง', 'พิพิธภัณฑ์ที่กล่าวถึงในบทความย่านวัฒนธรรมเวสต์เกาลูน'],
    harbour: ['เดินเล่นริมอ่าวเวสต์เกาลูน', 'ไอเดียเดินเล่นจากบทความย่านวัฒนธรรมเวสต์เกาลูน'],
    raohe: ['ตลาดกลางคืนเหราเหอ', 'ตลาดกลางคืนที่กล่าวถึงในบทความเที่ยวไทเปแบบประหยัด'],
    zoo: ['สวนสัตว์ไทเป', 'สถานที่ที่กล่าวถึงในบทความเที่ยวไทเปแบบประหยัด'],
    riverside: ['ปั่นจักรยานริมแม่น้ำในไทเป', 'กิจกรรมที่แนะนำในบทความเที่ยวไทเปแบบประหยัด'],
    cableCar: ['กระเช้าเมาคง', 'กระเช้าที่แนะนำในบทความของ Kinnso'],
    temple: ['วัดจื่อหนาน', 'สถานที่ที่กล่าวถึงในแผนเที่ยวเมาคงของ Kinnso'],
    trail: ['เส้นทางเดินจางซู่', 'เส้นทางเดินที่กล่าวถึงในแผนเที่ยวเมาคงของ Kinnso'],
  },
} satisfies Record<Locale, LocalizedReferences>;

export function referencesFor(locale: string) {
  if (!Object.hasOwn(copy, locale)) return { articles: [], places: [] };
  const language = locale as Locale;
  const reading = copy[language];
  const referenceArticles = (Object.keys(articles) as ArticleKey[]).map(key => {
    const [id, slug, city, names] = articles[key];
    const [title, summary] = reading[key];
    const sourceUrl = publicUrl(PUBLIC_ORIGIN + '/' + language + '/articles/destinations/' + slug);
    return { key, id, slug, city: reading[city], names, title, summary, sourceUrl, language };
  });
  const byKey = new Map(referenceArticles.map(article => [article.key, article]));
  const referencePlaces = (Object.keys(places) as PlaceKey[]).map(key => {
    const [id, articleKey, names] = places[key];
    const article = byKey.get(articleKey)!;
    const [title, summary] = reading[key];
    return { id, title, summary, names, articleId: article.id, city: article.city, language, sourceUrl: article.sourceUrl };
  });
  return { articles: referenceArticles, places: referencePlaces };
}
