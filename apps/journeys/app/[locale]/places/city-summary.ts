import type {PublicLanguage} from '../../../lib/seo/public-language';

type Summary = (city: string, count: string, names: string) => string;
export const citySummary: Record<PublicLanguage, Summary> = {
  en: (city, count, names) => `Explore ${count} places in ${city}, including ${names}. Compare nearby sights by distance and find local travel guides.`,
  'zh-HK': (city, count, names) => `${city}有甚麼景點值得去？從${names}等 ${count} 個景點揀選心水地點，按直線距離配搭附近行程，再參考當地旅遊攻略。`,
  'zh-tw': (city, count, names) => `${city}有哪些景點可以安排在同一天？從${names}等 ${count} 個景點出發，參考直線距離與在地旅遊文章，搭配順遊地點。`,
  'zh-cn': (city, count, names) => `${city}哪些景点适合一起游览？浏览${names}等 ${count} 个景点，参考直线距离和当地旅行攻略安排行程。`,
  ja: (city, count, names) => `${city}で一緒に回れる観光スポットは？${names}など${count}件の見どころを紹介。周辺スポットとの直線距離や旅行記事を参考に、行き先を選べます。`,
  ko: (city, count, names) => `${city} 여행에서 함께 둘러보기 좋은 곳은 어디일까요? ${names} 등 명소 ${count}곳을 살펴보고 주변 명소까지의 직선거리와 여행 기사를 참고해 일정을 짜 보세요.`,
  th: (city, count, names) => `เที่ยว${city}ที่ไหนดี? เลือกจากสถานที่ ${count} แห่ง เช่น ${names} เปรียบเทียบระยะทางเส้นตรงไปยังสถานที่ใกล้เคียงและอ่านคู่มือท่องเที่ยวเพื่อวางแผนทริป`,
};
