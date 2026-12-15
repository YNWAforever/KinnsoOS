import type {Reading} from '../../../lib/editorial/archive';
import {nativePath} from '../../../lib/editorial/copies';
import {originalNotes, reviewedPlanningTopic, taiwanNotes, type Note} from '../../../lib/places/planning-notes-data';
import type {PublicLanguage} from '../../../lib/seo/public-language';
import type {TripIntentContext} from '../../../lib/journey-flow/contracts';
import {journeyMeasurementEnabled} from '../../../lib/journey-flow/consent';
import {travellerTripIntentMode} from '../../../lib/pilot/traveller-request';
import {resolveDestinationIdForCity} from '../../../lib/seo/public-destinations';
import {TripIntentAction} from '../../travel/TripIntentAction';
import styles from './places.module.css';

const copy: Record<PublicLanguage, {heading: string; sources: string; plan: string}> = {
  en: {heading: 'Trip planning questions', sources: 'Sources', plan: 'Plan around this question'},
  'zh-HK': {heading: '行程快問快答', sources: '資料來源', plan: '以這個問題規劃行程'},
  'zh-tw': {heading: '台灣行程快問快答', sources: '資料來源', plan: '依這個問題規劃行程'},
  'zh-cn': {heading: '行程问答', sources: '资料来源', plan: '围绕这个问题规划行程'},
  ja: {heading: '旅の計画Q&A', sources: '参照先', plan: 'この質問から旅を計画する'},
  ko: {heading: '여행 준비 질문과 답변', sources: '출처', plan: '이 질문을 바탕으로 여행 계획하기'},
  th: {heading: 'ถามตอบเรื่องวางแผนเที่ยว', sources: 'แหล่งข้อมูล', plan: 'วางแผนเที่ยวจากคำถามนี้'},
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

export async function renderPlanningNotes({items, locale, cityPlan, pilotDestinations}: {
  items: Notes;
  locale: PublicLanguage;
  cityPlan?: Pick<TripIntentContext, 'cityId' | 'destinationId'> | null;
  pilotDestinations?: ReadonlyMap<string, string> | null;
}) {
  if (!items.length) return null;
  const destinations = new Map<string, string | null>();
  if (process.env.KINNSO_TRIP_INTENT_LOOP_ENABLED === 'true') {
    const mode = travellerTripIntentMode(process.env);
    if (mode === 'pilot' && pilotDestinations) {
      for (const note of items) {
        const destinationId = pilotDestinations.get(note.city);
        if (destinationId && reviewedPlanningTopic(note.city, note.slug)) {
          destinations.set(note.city, destinationId);
        }
      }
    } else if (mode === 'public') {
      if (cityPlan) destinations.set(cityPlan.cityId, cityPlan.destinationId);
      const cities = [...new Set(items.map(note => note.city))].filter(city => !destinations.has(city));
      await Promise.all(cities.map(async city => {
        destinations.set(city, await resolveDestinationIdForCity(city, process.env));
      }));
    }
  }
  const measurementEnabled = journeyMeasurementEnabled(process.env);
  const text = copy[locale];
  return <section aria-labelledby="planning-heading" data-testid="planning-notes">
    <div className={styles.summary}><h2 id="planning-heading">{text.heading}</h2></div>
    <div className={styles.notes}>
      {items.map(note => <article key={note.slug} id={'answer-'+note.slug}>
        <h3>{note.question}</h3>
        <p>{note.answer}</p>
        {note.reading && <a className={styles.link} href={note.reading.href}>{note.reading.title}</a>}
        {note.sources.map(source => <small key={source.url}>
          {text.sources}{' '}<a href={source.url} rel="external noreferrer">{source.label}</a>
        </small>)}
        {destinations.has(note.city) && note.sources.length > 0 && <TripIntentAction
          context={{planSource: 'answer', cityId: note.city, destinationId: destinations.get(note.city) ?? null,
            locale, topic: note.slug}}
          label={text.plan} className={styles.link} measurementEnabled={measurementEnabled}/>}
      </article>)}
    </div>
  </section>;
}
