import type {Reading} from '../../../lib/editorial/archive';
import {nativePath} from '../../../lib/editorial/copies';
import type {PublicLanguage} from '../../../lib/seo/public-language';
import styles from './places.module.css';

// Editorial associations only. Never add a city or a story to the index from this list.
const taiwanNotes = [
  {
    city: 'Q1867', slug: 'taipei-city-mall-guide',
    question: '台北車站轉車，想逛書街要往哪裡走？',
    answer: '沿 R 區中山地下街往中山站、雙連站走。書街在中山站往雙連站的路段。想找模型或電玩，則跟著 Y 區台北地下街的指標走。',
    label: '台北捷運', source: 'https://www.metro.taipei/cp.aspx?n=1DE23B423CA113D2',
  }, {
    city: 'Q1867', slug: 'kj-tips-guide-taiwan-taipei-senior-friendly-attractions',
    question: '帶長輩到二子坪，來回要走多遠？',
    answer: '二子坪遊客服務站到親水公園單程約 1.8 公里，原路來回約 3.6 公里。可視體力提早折返，出發前先確認無障礙設施與步道開放狀況。',
    label: '陽明山國家公園', source: 'https://www.ymsnp.gov.tw/ch/specialreport/accessible-travel/138',
  }, {
    city: 'Q181557', slug: 'skm-park-outlets-kaohsiung-caoya',
    question: '從高鐵左營站怎麼到鈴鹿賽道樂園？',
    answer: '搭高雄捷運紅線往小港方向，在草衙站從 2 號出口前往 SKM Park，再步行到樂園。安排行程時，記得把穿過商場的時間算進去。',
    label: '鈴鹿賽道樂園', source: 'https://www.suzukacircuitpark.com/mobile/Location',
  }, {
    city: 'Q245023', slug: 'kj-tips-guide-taiwan-taichung-dongfeng-bike-green-corridor',
    question: '想騎車看花梁鋼橋和九號隧道，該走哪一條？',
    answer: '選后豐鐵馬道。含延伸段單程約 5.8 公里，原路來回約 11.6 公里。東豐自行車綠廊單程約 13.6 公里，往石岡、東勢方向，兩條路線的里程要分開算。',
    label: '臺中市觀光旅遊網', source: 'https://travel.taichung.gov.tw/zh-tw/Attractions/Intro/89/',
  },
];

type Source = {label: string; url: string};

type Note = {
  city: string;
  slug: string;
  question: string;
  answer: string;
  sources: Source[];
  reading?: {href: string; title: string};
};

const originalNotes: Partial<Record<PublicLanguage, Note[]>> = {
  ja: [
    {
      city: 'Q1490', slug: 'asakusa-walk',
      question: '浅草駅から雷門・仲見世・浅草寺をどう回る？',
      answer: '浅草駅から雷門へ向かい、門をくぐって仲見世を抜けると浅草寺に着きます。お参りのあとも散歩を続けたいなら、隅田川沿いを次の目的地に。東京メトロ銀座線と都営浅草線のどちらからでも、浅草駅を出発点にできます。',
      sources: [{label: 'GO TOKYOの浅草ガイド', url: 'https://www.gotokyo.org/jp/destinations/eastern-tokyo/asakusa/index.html'}],
    },
    {
      city: 'Q35765', slug: 'osaka-castle-approaches',
      question: '大阪城の天守閣へ行くなら、どの駅で降りる？',
      answer: 'JR大阪環状線なら、大阪城公園駅から極楽橋を渡るルートと、森ノ宮駅から桜門を通るルートがあります。堀を眺めながら大手門から入りたいなら、地下鉄の谷町四丁目駅で下車。天守閣までは公園内も歩くので、駅に着いてからの移動時間も見込んでおきましょう。',
      sources: [{label: '大阪観光局の大阪城案内', url: 'https://osaka-info.jp/experience/ja/osaka/spot/200'}],
    },
  ],
  'zh-HK': [
    {
      city: 'Q8646', slug: 'star-ferry-piers',
      question: '中環去尖沙咀搭天星小輪，要去邊個碼頭？',
      answer: '由港島出發，去民光街的中環七號碼頭。由九龍回程，就去梳士巴利道的尖沙咀天星碼頭，認住「中環」方向。尖沙咀碼頭亦有去灣仔的航線，排隊前先睇清楚指示牌。',
      sources: [{label: '香港運輸署渡輪服務資料', url: 'https://www.td.gov.hk/tc/transport_in_hong_kong/public_transport/ferries/service_details/index_t.html'}],
    },
  ],
  en: [
    {
      city: 'Q334', slug: 'gardens-by-the-bay-visit',
      question: 'Which MRT exit should I use for Gardens by the Bay, and what can I see for free?',
      answer: 'Take Exit B at Bayfront MRT and follow the underground linkway. Cross Dragonfly Bridge or Meadow Bridge into the gardens. The Heritage Gardens and ground-level Supertree Grove are normally free. Check the official access notices before you go, since ticketed events can restrict entry to the Grove. Flower Dome and Cloud Forest require paid admission.',
      sources: [
        {label: 'Gardens by the Bay directions', url: 'https://www.gardensbythebay.com.sg/en/plan-your-visit/getting-here.html'},
        {label: 'Gardens by the Bay attractions', url: 'https://www.gardensbythebay.com.sg/en/things-to-do/attractions.html'},
      ],
    },
  ],
  th: [
    {
      city: 'Q1861', slug: 'wat-pho-wat-arun-crossing',
      question: 'เที่ยววัดโพธิ์กับวัดอรุณฯ ในวันเดียว ขึ้นเรือข้ามฟากที่ไหน?',
      answer: 'เริ่มที่วัดโพธิ์ แล้วเดินไปท่าเรือท่าเตียนเพื่อลงเรือข้ามแม่น้ำเจ้าพระยาไปวัดอรุณฯ ถ้าจะกลับมาเดินเที่ยวฝั่งพระนครต่อ ให้เผื่อเวลารอเรือขากลับ และเช็กเวลาเรือเที่ยวสุดท้ายที่ท่าก่อนออกเดินทาง',
      sources: [{label: 'เส้นทางเที่ยวเกาะรัตนโกสินทร์จาก VisitBangkok', url: 'https://visit.bangkok.go.th/th/plan-your-visit/route/134'}],
    },
  ],
};

const copy: Record<PublicLanguage, {heading: string; sources: string}> = {
  en: {heading: 'Trip planning questions', sources: 'Sources'},
  'zh-HK': {heading: '行程快問快答', sources: '資料來源'},
  'zh-tw': {heading: '台灣行程快問快答', sources: '資料來源'},
  'zh-cn': {heading: '行程问答', sources: '资料来源'},
  ja: {heading: '旅の計画Q&A', sources: '参照先'},
  ko: {heading: '여행 준비 질문과 답변', sources: '출처'},
  th: {heading: 'ถามตอบเรื่องวางแผนเที่ยว', sources: 'แหล่งข้อมูล'},
};

export function planningNotes(locale: PublicLanguage, rows: Reading[], cities: ReadonlySet<string>): Note[] {
  if (locale !== 'zh-tw') return (originalNotes[locale] ?? []).filter(note => cities.has(note.city));
  return taiwanNotes.flatMap(({label, source, ...note}) => {
    if (!cities.has(note.city)) return [];
    const row = rows.find(r => r.locale === locale && r.newsroom === 'imported' &&
      r.id === 'destinations/' + note.slug);
    const href = row && nativePath(row);
    return row && href
      ? [{...note, sources: [{label, url: source}], reading: {href, title: row.title}}]
      : [];
  });
}

export type Notes = ReturnType<typeof planningNotes>;

export function PlanningNotes({items, locale}: {items: Notes; locale: PublicLanguage}) {
  if (!items.length) return null;
  const text = copy[locale];
  return <section aria-labelledby="planning-heading" data-testid="planning-notes">
    <div className={styles.summary}><h2 id="planning-heading">{text.heading}</h2></div>
    <div className={styles.notes}>
      {items.map(note => <article key={note.slug}>
        <h3>{note.question}</h3>
        <p>{note.answer}</p>
        {note.reading && <a className={styles.link} href={note.reading.href}>{note.reading.title}</a>}
        {note.sources.map(source => <small key={source.url}>
          {text.sources}{' '}<a href={source.url} rel="external noreferrer">{source.label}</a>
        </small>)}
      </article>)}
    </div>
  </section>;
}
