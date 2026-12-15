import assert from 'node:assert/strict';
import test from 'node:test';

export const guideId = 'a1111111-1111-4111-8111-111111111111';
export const weekly = {
  from: '2026-12-01', to: '2026-12-15', cohortComplete: true,
  stages: [
    {stage: 'plan_started', flows: 4}, {stage: 'planner_opened', flows: 3},
    {stage: 'device_trip_saved', flows: 2}, {stage: 'account_trip_saved', flows: 1},
    {stage: 'matched_guide_opened', flows: 1}, {stage: 'matched_guide_bookmarked', flows: 0},
    {stage: 'trip_returned', flows: 1}, {stage: 'booking_interest', flows: 0},
  ],
  bySource: [{source: 'google', stage: 'plan_started', flows: 4}],
  bySurface: [{surface: 'city', stage: 'plan_started', flows: 4}],
  byLocale: [{locale: 'zh-HK', stage: 'plan_started', flows: 4}],
  byContent: [{surface: 'city', locale: 'zh-HK', content: 'Q1490', stage: 'plan_started', flows: 4}],
  bookingRequests:0, byCity:[{cityId:'Q1490',stage:'plan_started',flows:4}],
  shelves:[{cityId:'Q1490',locale:'zh-HK',observations:5,empty:2}],
  topGuides: [{guideId, opens: 1, bookmarks: 0, bookingRequests: 0}],
};
export const events = {...weekly, from: '2026-11-17', cohortComplete: false};

const report = () => import('../lib/journey-flow/report.ts');

test('completed cohorts use the appropriate preceding stage for each branch', async () => {
  const {parseJourneyFlowReport, journeyFlowRates} = await report();
  const value = parseJourneyFlowReport(weekly);
  assert.deepEqual(value, weekly);
  assert.deepEqual(journeyFlowRates(value), {
    plan_started: null, planner_opened: .75, device_trip_saved: 2/3, account_trip_saved: 1/3,
    matched_guide_opened: 1/3, matched_guide_bookmarked: 0, trip_returned: 1, booking_interest: 0,
  });
  assert.equal(journeyFlowRates({...value, stages: value.stages.map(row => ({...row, flows: 0}))}).planner_opened, null);
});

test('28-day event counts and guide IDs remain visible with all rates null', async () => {
  const {parseJourneyFlowReport, journeyFlowRates} = await report();
  const value = parseJourneyFlowReport(events);
  assert.equal(value.stages[2].flows, 2);
  assert.equal(value.topGuides[0].guideId, guideId);
  assert.ok(Object.values(journeyFlowRates(value)).every(rate => rate === null));
  assert.equal(parseJourneyFlowReport({...events, cohortComplete:true}), null);
});

test('the aggregate boundary rejects malformed, duplicate, unsupported and private fields', async () => {
  const {parseJourneyFlowReport} = await report();
  for (const value of [
    null, {...weekly, from: '2026-02-31'}, {...weekly, from: weekly.to},
    {...weekly, stages: []}, {...weekly, stages: [...weekly.stages, weekly.stages[0]]},
    {...weekly, stages: weekly.stages.map(row => ({...row, flows: -1}))},
    {...weekly, stages: weekly.stages.map(row => ({...row, flows: 1.5}))},
    {...weekly, bySource: [{source: 'invalid', stage: 'plan_started', flows: 1}]},
    {...weekly, bySource: [...weekly.bySource, ...weekly.bySource]},
    {...weekly, bySurface: [{surface: 'explore', stage: 'plan_started', flows: 1}]},
    {...weekly, byLocale: [{locale: 'fr', stage: 'plan_started', flows: 1}]},
    {...weekly, byContent: [{...weekly.byContent[0], content: 'Q001'}]},
    {...weekly, byContent: [{...weekly.byContent[0], surface: 'answer', content: guideId}]},
    {...weekly, topGuides: [{...weekly.topGuides[0], opens: -1}]},
    {...weekly, topGuides: [weekly.topGuides[0], {...weekly.topGuides[0], guideId: guideId.toUpperCase()}]},
    {...weekly, topGuides: [{...weekly.topGuides[0], subjectDigest: 'private'}]},
    {...weekly, flowDigest: 'private'},
  ]) assert.equal(parseJourneyFlowReport(value), null, JSON.stringify(value));
});

test('single-valued dimension totals cannot exceed distinct flows at a stage', async () => {
  const {parseJourneyFlowReport} = await report();
  for (const [field,key,first,second] of [
    ['bySource','source','google','bing'],
    ['bySurface','surface','city','place'],
    ['byLocale','locale','en','zh-HK'],
    ['byContent','content','Q1490','Q90'],
  ]) {
    const dimensions = field === 'byContent' ? {surface:'city',locale:'en'} : {};
    const rows = [first,second].map(label => ({...dimensions,[key]:label,stage:'plan_started',flows:3}));
    assert.equal(parseJourneyFlowReport({...weekly,[field]:rows}), null, field);
    rows[1].flows = 1;
    assert.ok(parseJourneyFlowReport({...weekly,[field]:rows}), field);
  }
});

test('each guide count is bounded by its stage while multiple guides may share one flow', async () => {
  const {parseJourneyFlowReport} = await report();
  const guide = weekly.topGuides[0];
  for (const [field,flows] of [['opens',2],['bookmarks',1],['bookingRequests',1]]) {
    assert.equal(parseJourneyFlowReport({...weekly,topGuides:[{...guide,[field]:flows}]}), null, field);
  }
  assert.ok(parseJourneyFlowReport({...weekly,topGuides:[
    guide,{...guide,guideId:'b1111111-1111-4111-8111-111111111111'},
  ]}));
});

test('city and other content each have a separate 30-entry ranking', async () => {
  const {parseJourneyFlowReport} = await report();
  const ranked = {...events, stages:events.stages.map(row => row.stage === 'plan_started' ? {...row,flows:62} : row)};
  const rows = surface => Array.from({length:31}, (_,i) => ({
    surface, locale:'en', content:'Q' + (i+1), stage:'plan_started', flows:1,
  }));
  const cities = rows('city');
  const places = rows('place');
  assert.ok(parseJourneyFlowReport({...ranked,byContent:[...cities.slice(0,30),...places.slice(0,30)]}));
  assert.equal(parseJourneyFlowReport({...ranked,byContent:[...cities,...places.slice(0,30)]}), null);
  assert.equal(parseJourneyFlowReport({...ranked,byContent:[...cities.slice(0,30),...places]}), null);
});

test('the report client validates the request and reads a private, matching report', async () => {
  const {getJourneyFlowReport} = await report();
  const request = async (path, options) => {
    assert.equal(path, '/api/ops/discovery/trip-intent?days=28&day=2026-12-15');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.credentials, 'same-origin');
    return Response.json({ok:true,data:events});
  };
  assert.deepEqual(await getJourneyFlowReport(28,'2026-12-15',request), events);
  assert.equal(await getJourneyFlowReport(7,undefined,async () => Response.json({ok:true,data:events})), null);
  assert.equal(await getJourneyFlowReport(7,undefined,async () => Response.json({ok:false},{status:403})), null);
});

test('both Ops languages show cohort rates, event counts, public links and measurement availability', async () => {
  const {build} = await import('esbuild');
  const {createRequire} = await import('node:module');
  const {fileURLToPath} = await import('node:url');
  const {createElement} = await import('react');
  const {renderToStaticMarkup} = await import('react-dom/server');
  const entry = fileURLToPath(new URL('../app/[locale]/ops/discovery/TripIntentReport.tsx', import.meta.url));
  const result = await build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs',
    jsx:'automatic',outdir:'memory',loader:{'.css':'empty'},external:['react','react/*']});
  const module = {exports:{}};
  new Function('module','exports','require',result.outputFiles.find(file => file.path.endsWith(".js")).text)(module,module.exports,createRequire(import.meta.url));
  const render = props => renderToStaticMarkup(createElement(module.exports.TripIntentReport,props));
  for (const locale of ['en','zh-HK']) {
    const completed = {...weekly,shelves:[...weekly.shelves,{cityId:'Q90',locale:'ja',observations:2,empty:0}]};
    const monthly = {...events,shelves:[{cityId:'Q1490',locale:'zh-HK',observations:9,empty:1},
      {cityId:'Q8646',locale:'en',observations:3,empty:3}], byContent:[...events.byContent,
      {surface:'answer',locale:'ja',content:'asakusa-walk',stage:'plan_started',flows:1}], stages:events.stages.map(row => ({...row,flows:row.flows * 2}))};
    const html = render({locale, reports:{weekly:completed,monthly}});
    assert.match(html, locale === 'en' ? /Consent coverage unknown/ : /同意追蹤的覆蓋率不明/);
    assert.match(html, locale === 'en' ? /Incomplete 28-day lookahead/ : /28 天觀察期尚未完成/);
    assert.match(html, /75%/);
    const shelfTitle = locale === 'en' ? 'Weekly guide shelf empty rate' : '每週攻略列表空白比率';
    const shelfTable = html.split('aria-label="'+shelfTitle+'"')[1]?.split('</table>')[0];
    assert.match(shelfTable ?? '', /<th role="rowheader" scope="row">Q1490<\/th><td role="cell"><span aria-hidden="true">[^<]+<\/span>zh-HK<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>5<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>2<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>40%<\/td>/);
    assert.match(shelfTable ?? '', /<th role="rowheader" scope="row">Q90<\/th><td role="cell"><span aria-hidden="true">[^<]+<\/span>ja<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>2<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>0<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>0%<\/td>/);
    assert.doesNotMatch(shelfTable, /Q8646/);
    const monthlyTitle = locale === 'en' ? '28-day guide shelf counts' : '28 天攻略列表次數';
    const monthlyTable = html.split('aria-label="'+monthlyTitle+'"')[1]?.split('</table>')[0];
    assert.match(monthlyTable ?? '', /<th role="rowheader" scope="row">Q1490<\/th><td role="cell"><span aria-hidden="true">[^<]+<\/span>zh-HK<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>9<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>1<\/td>/);
    assert.match(monthlyTable ?? '', /<th role="rowheader" scope="row">Q8646<\/th><td role="cell"><span aria-hidden="true">[^<]+<\/span>en<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>3<\/td><td role="cell"><span aria-hidden="true">[^<]+<\/span>3<\/td>/);
    assert.doesNotMatch(monthlyTable ?? '', /%/);
    assert.ok(html.includes('href="/ja/readings#answer-asakusa-walk"'));
    assert.match(html, />0% <small/);
    assert.match(html, />8<\/td>/);
    assert.ok(html.includes('href="/zh-HK/places/cities/q1490"'));
    assert.ok(html.includes('href="/' + locale + '/g/' + guideId + '"'));
    const missingShelf = render({locale,reports:{weekly:{...weekly,shelves:[]},monthly}});
    assert.ok(missingShelf.includes('<h3>' + shelfTitle + '</h3>'));
    assert.ok(!missingShelf.includes('aria-label="' + shelfTitle + '"'));
    assert.ok(missingShelf.includes('<h3>' + shelfTitle + '</h3><p role="status">' +
      (locale === 'en' ? 'Measurement unavailable.' : '暫無量測資料。') + '</p>'));
    assert.doesNotMatch(missingShelf, /NaN%/);
    const zeroWeekly = {...weekly, stages:weekly.stages.map(row => ({...row,flows:0})),
      shelves:[], bySource:[], bySurface:[], byLocale:[], byContent:[], topGuides:[]};
    const pruned = render({locale,reports:{weekly:zeroWeekly,monthly}});
    const weeklyLabel = locale === 'en' ? 'Seven-day completed cohort' : '已完成觀察的七天群組';
    assert.ok(pruned.includes('<h3>' + weeklyLabel + '</h3>'));
    assert.ok(!pruned.includes('aria-label="' + weeklyLabel + '"'));
    assert.match(pruned, locale === 'en' ? /Measurement unavailable/ : /暫無量測資料/);
    assert.match(pruned, />8<\/td>/);
    assert.doesNotMatch(render({locale,reports:{weekly:zeroWeekly,monthly:null}}), /<table/);
    const unavailable = render({locale,reports:{weekly:null,monthly:null}});
    assert.match(unavailable, locale === 'en' ? /Measurement unavailable/ : /暫無量測資料/);
    assert.doesNotMatch(unavailable, /<table/);
  }
});

test('interested flows and confirmed requests have independent bounds',async()=>{
  const {parseJourneyFlowReport}=await report();
  const value={...weekly,stages:weekly.stages.map(row=>row.stage==='booking_interest'?{...row,flows:1}:row),
    bookingRequests:2,topGuides:[{...weekly.topGuides[0],bookingRequests:2}]};
  assert.deepEqual(parseJourneyFlowReport(value),value);
  for(const patch of [{bookingRequests:1},{bookingRequests:-1},{byCity:[{...value.byCity[0],flows:5}]},
    {shelves:[{...value.shelves[0],empty:6}]},{shelves:[{...value.shelves[0],cityId:'private'}]},
    {shelves:[{...value.shelves[0],tripId:guideId}]}])assert.equal(parseJourneyFlowReport({...value,...patch}),null);
});

test('destination coverage includes cities and locales beyond top content slots',async()=>{
  const {parseJourneyFlowReport}=await report();
  const byCity=Array.from({length:31},(_,i)=>({stage:'plan_started',cityId:'Q'+(i+1),flows:1}));
  const shelves=byCity.flatMap(({cityId})=>['en','zh-HK','zh-tw','zh-cn','ja','ko','th'].map(locale=>
    ({cityId,locale,observations:1,empty:0})));
  assert.ok(parseJourneyFlowReport({...weekly,stages:weekly.stages.map(row=>row.stage==='plan_started'?{...row,flows:31}:row),byCity,shelves}));
});
