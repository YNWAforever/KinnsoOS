import type {PublicLanguage} from '../../../lib/seo/public-language';

type Copy = {
  planPlace: string; planCity: (city: string) => string;
  cities: string; collection: (city: string) => string;
  summary: (count: string, names: string) => string;
  nearby: (name: string) => string; distance: string;
  archive: string; intro: string; keyword: string; empty: string; unavailable: string;
  related: (city: string) => string; all: string; source: string;
};

const traditional: Copy = {
  planPlace: '規劃這趟旅程', planCity: city => '規劃' + city + '行程',
  cities: '按城市探索', collection: city => city + '景點',
  summary: (count, names) => `收錄 ${count} 個景點，包括${names}。選擇景點即可查看位置或建立攻略。`,
  nearby: name => name + '附近的景點', distance: '直線距離',
  archive: '旅遊文章庫', intro: '按城市或關鍵字搜尋 Kinnso 的自由行攻略、美食推介和購物情報，配搭附近景點規劃行程。',
  keyword: '搜尋文章', empty: '找不到符合條件的文章', unavailable: '暫時無法載入文章', related: city => city + '旅遊文章',
  all: '查看全部文章', source: '在 Kinnso.ai 閱讀原文',
};

export const discoveryCopy: Record<PublicLanguage, Copy> = {
  en: {
    planPlace: 'Plan this trip', planCity: city => 'Plan a trip to ' + city,
    cities: 'Browse by city', collection: city => 'Places in ' + city,
    summary: (count, names) => `Explore ${count} ${count === '1' ? 'place' : 'places'}, including ${names}. Choose a place to see its location or start a guide.`,
    nearby: name => 'Near ' + name, distance: 'Straight-line distance',
    archive: 'Travel articles', intro: 'Search Kinnso travel guides by city or keyword. Find local food recommendations, shopping tips and places to visit on the same trip.',
    keyword: 'Search articles', empty: 'No articles found', unavailable: 'Articles are temporarily unavailable', related: city => 'Articles about ' + city,
    all: 'View all articles', source: 'Read on Kinnso.ai',
  },
  'zh-HK': traditional,
  'zh-tw': {
    ...traditional, cities: '依城市探索', archive: '旅遊文章總覽', intro: '依城市或關鍵字搜尋 Kinnso 的旅遊攻略、美食推薦與購物指南，搭配附近景點安排自由行。',
    summary: (count, names) => `共 ${count} 個景點，包含${names}。選擇景點即可查看位置或建立指南。`,
  },
  'zh-cn': {
    planPlace: '规划这次旅行', planCity: city => '规划去' + city + '的旅行',
    cities: '按城市探索', collection: city => city + '景点',
    summary: (count, names) => `收录 ${count} 个景点，包括${names}。选择景点即可查看位置或创建攻略。`,
    nearby: name => name + '附近的景点', distance: '直线距离',
    archive: '旅行文章库', intro: '按城市或关键词查找 Kinnso 的旅行攻略、美食推荐和购物指南，搭配周边景点规划行程。',
    keyword: '搜索文章', empty: '没有找到符合条件的文章', unavailable: '暂时无法加载文章', related: city => city + '旅行文章',
    all: '查看全部文章', source: '在 Kinnso.ai 阅读原文',
  },
  ja: {
    planPlace: 'この旅を計画する', planCity: city => city + 'への旅を計画する',
    cities: '都市から探す', collection: city => city + 'の観光スポット',
    summary: (count, names) => `${names}など${count}件のスポットを掲載。スポットを選ぶと、位置の確認やガイドの作成ができます。`,
    nearby: name => name + '周辺のスポット', distance: '直線距離',
    archive: '旅行記事一覧', intro: '都市やキーワードから、Kinnso の旅行記事を検索。現地のグルメや買い物情報、周辺の観光スポットを旅の計画に役立てましょう。',
    keyword: '記事を検索', empty: '該当する記事がありません', unavailable: '現在記事を読み込めません', related: city => city + 'の旅行記事',
    all: 'すべての記事を見る', source: 'Kinnso.ai で全文を読む',
  },
  ko: {
    planPlace: '이 여행 계획하기', planCity: city => city + ' 여행 계획하기',
    cities: '도시별로 보기', collection: city => city + ' 명소',
    summary: (count, names) => `${names} 등 명소 ${count}곳을 둘러보세요. 명소를 선택하면 위치를 확인하거나 가이드를 만들 수 있어요.`,
    nearby: name => name + ' 주변 명소', distance: '직선거리',
    archive: '여행 기사 모음', intro: '도시나 키워드로 Kinnso 여행 기사를 찾아보세요. 현지 맛집과 쇼핑 정보, 주변 관광지를 살펴보며 여행 일정을 짜 보세요.',
    keyword: '기사 검색', empty: '검색된 기사가 없습니다', unavailable: '지금은 기사를 불러올 수 없습니다', related: city => city + ' 여행 기사',
    all: '전체 기사 보기', source: 'Kinnso.ai에서 원문 읽기',
  },
  th: {
    planPlace: 'วางแผนทริปนี้', planCity: city => 'วางแผนเที่ยว' + city,
    cities: 'สำรวจตามเมือง', collection: city => 'สถานที่ใน' + city,
    summary: (count, names) => `สำรวจสถานที่ ${count} แห่ง เช่น ${names} เลือกสถานที่เพื่อดูตำแหน่งหรือเริ่มสร้างคู่มือ`,
    nearby: name => 'สถานที่ใกล้' + name, distance: 'ระยะทางเป็นเส้นตรง',
    archive: 'คลังบทความท่องเที่ยว', intro: 'ค้นหาบทความของ Kinnso ตามเมืองหรือคำสำคัญ เลือกร้านอาหาร แหล่งช้อปปิ้ง และสถานที่ใกล้เคียงเพื่อวางแผนเที่ยว',
    keyword: 'ค้นหาบทความ', empty: 'ไม่พบบทความ', unavailable: 'ไม่สามารถโหลดบทความได้ในขณะนี้', related: city => 'บทความท่องเที่ยวเกี่ยวกับ' + city,
    all: 'ดูบทความทั้งหมด', source: 'อ่านต้นฉบับบน Kinnso.ai',
  },
};
