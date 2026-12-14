import type {Reading} from '../../../lib/editorial/archive';
import {nativePath} from '../../../lib/editorial/copies';
import type {PublicLanguage} from '../../../lib/seo/public-language';
import styles from './places.module.css';

// Editorial associations only. Never add a city or a story to the index from this list.
const notes = [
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

export function planningNotes(locale: PublicLanguage, rows: Reading[], cities: ReadonlySet<string>) {
  if (locale !== 'zh-tw') return [];
  return notes.flatMap(note => {
    if (!cities.has(note.city)) return [];
    const row = rows.find(r => r.locale === locale && r.newsroom === 'imported' &&
      r.id === 'destinations/' + note.slug);
    const href = row && nativePath(row);
    return row && href ? [{...note, href, title: row.title}] : [];
  });
}

export type Notes = ReturnType<typeof planningNotes>;

export function PlanningNotes({items}: {items: Notes}) {
  if (!items.length) return null;
  return <section aria-labelledby="planning-heading" data-testid="planning-notes">
    <div className={styles.summary}><h2 id="planning-heading">台灣行程快問快答</h2></div>
    <div className={styles.notes}>
      {items.map(note => <article key={note.slug}>
        <h3>{note.question}</h3>
        <p>{note.answer}</p>
        <a className={styles.link} href={note.href}>{note.title}</a>
        <small>資料來源　<a href={note.source} rel="external noreferrer">{note.label}</a></small>
      </article>)}
    </div>
  </section>;
}
