import type {WorldCategory, WorldRegion} from '../../../lib/places/world-types';
import type {PublicLanguage} from '../../../lib/seo/public-language';

type Labels = {
  title: string; intro: string; keyword: string; search: string;
  region: string; allRegions: string; category: string; allCategories: string;
  regions: Record<WorldRegion, string>; categories: Record<WorldCategory, string>;
  results: string; clear: string; previous: string; next: string; page: string;
  empty: string; invalid: string; unavailable: string; retry: string;
  back: string; coordinates: string; timezone: string; map: string; source: string;
  guide: string; account: string;
};

const traditional: Labels = {
  title: '世界景點庫', intro: '按城市或地區搵景點，從地標、博物館到自然景觀，查看位置和附近景點，編排你的旅遊攻略。',
  keyword: '景點、城市或國家', search: '搜尋', region: '地區', allRegions: '所有地區', category: '類別', allCategories: '所有類別',
  regions: {asia: '亞洲', europe: '歐洲', africa: '非洲', 'north-america': '北美洲', 'south-america': '南美洲', oceania: '大洋洲'},
  categories: {landmark: '地標', museum: '博物館', nature: '自然景觀', historic: '歷史古蹟', culture: '文化景點', viewpoint: '觀景點'},
  results: '搜尋結果', clear: '清除篩選', previous: '上一頁', next: '下一頁', page: '頁碼',
  empty: '找不到符合條件的景點', invalid: '請檢查搜尋條件', unavailable: '暫時無法載入景點', retry: '重試',
  back: '返回景點庫', coordinates: '經緯度', timezone: '時區', map: '在 Google 地圖查看', source: '資料來源',
  guide: '用這個景點建立攻略', account: '需登入 Kinnso 帳戶。',
};

export const labels: Record<PublicLanguage, Labels> = {
  en: {
    title: 'Places Library', intro: 'Find landmarks, museums and parks by city or country. Check locations, compare nearby sights and start a travel guide.',
    keyword: 'Place, city or country', search: 'Search', region: 'Region', allRegions: 'All regions', category: 'Category', allCategories: 'All categories',
    regions: {asia: 'Asia', europe: 'Europe', africa: 'Africa', 'north-america': 'North America', 'south-america': 'South America', oceania: 'Oceania'},
    categories: {landmark: 'Landmark', museum: 'Museum', nature: 'Nature', historic: 'Historic site', culture: 'Culture', viewpoint: 'Viewpoint'},
    results: 'Results', clear: 'Clear filters', previous: 'Previous', next: 'Next', page: 'Page',
    empty: 'No places found', invalid: 'Check your search filters', unavailable: 'Places are temporarily unavailable', retry: 'Try again',
    back: 'Back to places', coordinates: 'Coordinates', timezone: 'Time zone', map: 'Open in Google Maps', source: 'Source',
    guide: 'Use in a new guide', account: 'Requires a Kinnso account.',
  },
  'zh-HK': traditional,
  'zh-tw': {
    ...traditional, intro: '依城市、國家或景點名稱搜尋世界各地的地標、博物館與自然景觀。查看位置、比較附近景點，規劃自己的旅遊指南。',
    guide: '用這個景點建立指南', account: '需登入 Kinnso 帳號。編輯器將以英文開啟。',
  },
  'zh-cn': {
    title: '世界景点库', intro: '按城市、国家或景点名称查找地标、博物馆和自然景观。查看位置，比较附近的景点，规划自己的旅行攻略。',
    keyword: '景点、城市或国家', search: '搜索', region: '地区', allRegions: '所有地区', category: '类别', allCategories: '所有类别',
    regions: {asia: '亚洲', europe: '欧洲', africa: '非洲', 'north-america': '北美洲', 'south-america': '南美洲', oceania: '大洋洲'},
    categories: {landmark: '地标', museum: '博物馆', nature: '自然景观', historic: '历史古迹', culture: '文化景点', viewpoint: '观景点'},
    results: '搜索结果', clear: '清除筛选', previous: '上一页', next: '下一页', page: '页码',
    empty: '没有找到符合条件的景点', invalid: '请检查搜索条件', unavailable: '暂时无法加载景点', retry: '重试',
    back: '返回景点库', coordinates: '经纬度', timezone: '时区', map: '在 Google 地图中查看', source: '数据来源',
    guide: '用这个景点创建攻略', account: '需要登录 Kinnso 账号。编辑器将以英语打开。',
  },
  ja: {
    title: '世界の観光スポット', intro: '都市名や国名から世界の名所、美術館、公園を探せます。地図上の位置や周辺の見どころを確認して、自分だけの旅行ガイドを作りましょう。',
    keyword: 'スポット名・都市名・国名', search: '検索', region: '地域', allRegions: 'すべての地域', category: 'カテゴリ', allCategories: 'すべてのカテゴリ',
    regions: {asia: 'アジア', europe: 'ヨーロッパ', africa: 'アフリカ', 'north-america': '北アメリカ', 'south-america': '南アメリカ', oceania: 'オセアニア'},
    categories: {landmark: 'ランドマーク', museum: '博物館', nature: '自然', historic: '史跡', culture: '文化施設', viewpoint: '展望スポット'},
    results: '検索結果', clear: '条件をクリア', previous: '前へ', next: '次へ', page: 'ページ',
    empty: '該当するスポットがありません', invalid: '検索条件をご確認ください', unavailable: '現在スポットを読み込めません', retry: '再試行',
    back: '一覧に戻る', coordinates: '緯度・経度', timezone: 'タイムゾーン', map: 'Google マップで開く', source: '出典',
    guide: 'このスポットでガイドを作成', account: 'Kinnso アカウントが必要です。編集画面は英語で開きます。',
  },
  ko: {
    title: '세계 명소 찾기', intro: '도시나 국가별로 명소와 박물관, 공원을 찾아보세요. 위치와 주변 볼거리를 확인하고 나만의 여행 가이드를 만들 수 있어요.',
    keyword: '명소, 도시 또는 국가', search: '검색', region: '지역', allRegions: '모든 지역', category: '유형', allCategories: '모든 유형',
    regions: {asia: '아시아', europe: '유럽', africa: '아프리카', 'north-america': '북아메리카', 'south-america': '남아메리카', oceania: '오세아니아'},
    categories: {landmark: '랜드마크', museum: '박물관', nature: '자연', historic: '유적지', culture: '문화 명소', viewpoint: '전망 명소'},
    results: '검색 결과', clear: '필터 초기화', previous: '이전', next: '다음', page: '페이지',
    empty: '검색 결과가 없습니다', invalid: '검색 조건을 확인해 주세요', unavailable: '지금은 명소를 불러올 수 없습니다', retry: '다시 시도',
    back: '명소 목록으로', coordinates: '위도 및 경도', timezone: '시간대', map: 'Google 지도에서 열기', source: '출처',
    guide: '이 명소로 새 가이드 만들기', account: 'Kinnso 계정이 필요합니다. 편집기는 영어로 열립니다.',
  },
  th: {
    title: 'คลังสถานที่ทั่วโลก', intro: 'ค้นหาสถานที่สำคัญ พิพิธภัณฑ์ และสวนสาธารณะตามเมืองหรือประเทศ ดูตำแหน่งและสถานที่ใกล้เคียงเพื่อจัดทำคู่มือท่องเที่ยวของคุณ',
    keyword: 'สถานที่ เมือง หรือประเทศ', search: 'ค้นหา', region: 'ภูมิภาค', allRegions: 'ทุกภูมิภาค', category: 'ประเภท', allCategories: 'ทุกประเภท',
    regions: {asia: 'เอเชีย', europe: 'ยุโรป', africa: 'แอฟริกา', 'north-america': 'อเมริกาเหนือ', 'south-america': 'อเมริกาใต้', oceania: 'โอเชียเนีย'},
    categories: {landmark: 'สถานที่สำคัญ', museum: 'พิพิธภัณฑ์', nature: 'ธรรมชาติ', historic: 'แหล่งประวัติศาสตร์', culture: 'แหล่งวัฒนธรรม', viewpoint: 'จุดชมวิว'},
    results: 'ผลการค้นหา', clear: 'ล้างตัวกรอง', previous: 'ก่อนหน้า', next: 'ถัดไป', page: 'หน้า',
    empty: 'ไม่พบสถานที่', invalid: 'โปรดตรวจสอบเงื่อนไขการค้นหา', unavailable: 'ไม่สามารถโหลดสถานที่ได้ในขณะนี้', retry: 'ลองอีกครั้ง',
    back: 'กลับไปที่คลังสถานที่', coordinates: 'พิกัด', timezone: 'เขตเวลา', map: 'เปิดใน Google Maps', source: 'แหล่งข้อมูล',
    guide: 'ใช้สถานที่นี้สร้างคู่มือใหม่', account: 'ต้องมีบัญชี Kinnso ตัวแก้ไขจะเปิดเป็นภาษาอังกฤษ',
  },
};
