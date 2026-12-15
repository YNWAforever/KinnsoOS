import {createRoot} from 'react-dom/client';
import {useEffect, useState} from 'react';
import {AppContext} from '../../../app/travel/ui';
import {TripIntentAction} from '../../../app/travel/TripIntentAction';
import {TelemetryConsent} from '../../../app/travel/TelemetryConsent';
import {UnsavedDraftNavigationProvider} from '../../../app/travel/UnsavedDraftGuard';
import {ConversationHome} from '../../../app/workroom/ConversationHome';
import {TaskStarter} from '../../../app/workroom/TaskStarter';
import {TripWorkspace} from '../../../app/travel/TripWorkspace';
import {BookmarkWorkspace, GuideWorkspace} from '../../../app/travel/GuideWorkspace';
import {invalidateAccountViews} from '../../../lib/trips/local-drafts';
import {reviewedPlanningTopic} from '../../../lib/places/planning-notes-data';
import {readStudioTripIntent} from '../../../lib/journey-flow/studio-context';
import type {StudioTripIntent} from '../../../lib/journey-flow/studio-context';

type FixtureIds = Record<'account' | 'otherAccount' | 'trip' | 'destination' | 'guide' | 'booking', string>;

function selection(locale: string, destinationId: string): StudioTripIntent {
  return locale === 'en' ? {
    context: {planSource: 'answer', cityId: 'Q334', topic: 'gardens-by-the-bay-visit', destinationId, locale: 'en'},
    label: reviewedPlanningTopic('Q334','gardens-by-the-bay-visit')!.question,
  } : {
    context: {planSource: 'place', cityId: 'Q1490', placeId: 'Q615183', destinationId, locale: 'zh-HK'},
    label: '淺草寺 · 東京',
  };
}

function ReleaseFixture({releaseIds}: {releaseIds: FixtureIds}) {
  const [, locale, section, resource] = location.pathname.split('/');
  const [actor, setActor] = useState(() => sessionStorage.getItem('fixture-account'));
  const [, setUrl] = useState(location.href);
  useEffect(() => {
    const update = () => setUrl(location.href);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  function switchAccount() {
    sessionStorage.setItem('fixture-account', releaseIds.otherAccount);
    invalidateAccountViews(releaseIds.otherAccount, true);
    setActor(releaseIds.otherAccount);
  }
  const t = (en: string, zh: string) => locale === 'en' ? en : zh;
  const href = (path: string) => '/' + locale + '/' + path;
  const app = {locale, ready: true, tripGuideMatchingEnabled: true, t, href} as React.ContextType<typeof AppContext>;
  const [tripIntent,setTripIntent]=useState<StudioTripIntent|null>(null);
  useEffect(()=>{
    if(section!=='workroom'||resource!=='plan')return;
    const origin=location.origin;
    void readStudioTripIntent(new URLSearchParams(location.search),locale==='en'?'en':'zh-HK',{
      KINNSO_ENVIRONMENT:'local',KINNSO_SUPABASE_URL:origin,KINNSO_APPROVED_SUPABASE_ORIGIN:origin,
      KINNSO_LEGACY_AUTH_ORIGIN:origin,KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
    },async url=>new URL(String(url)).pathname.endsWith('/places')
      ? Response.json([{id:'edade34e-75b1-5aba-a31b-da600c8789c4',provider_place_id:'wikidata:Q615183',status:'active'}])
      : Response.json([{destination_id:releaseIds.destination}])).then(setTripIntent);
  },[section,resource,locale,releaseIds]);
  let content;
  if (section === 'readings' || section === 'places') {
    const entry = selection(locale, releaseIds.destination);
    content = <><h1>{entry.label}</h1><TripIntentAction context={entry.context} label={t('Plan with Studio', '用 Studio 規劃行程')} measurementEnabled/></>;
  } else if (section === 'workroom' && resource === 'plan') {
    content = <ConversationHome actorId={actor} tripIntent={tripIntent} journeyFlowEnabled/>;
  } else if (section === 'workroom' && location.search === '?template=T1') {
    content = <TaskStarter actorId={actor} templateId="T1"/>;
  } else if (section === 'trips' && resource) {
    content = <TripWorkspace id={resource} actorId={actor}/>;
  } else if (section === 'trips') {
    content = <TripWorkspace actorId={actor}/>;
  } else if (section === 'g' && resource) {
    content = <GuideWorkspace key={actor ?? 'guest'} id={resource} actorId={actor}/>;
  } else if (section === 'saved') {
    content = <BookmarkWorkspace actorId={actor}/>;
  } else {
    throw Error('Unexpected fixture page ' + location.pathname);
  }
  return <AppContext.Provider value={app}><UnsavedDraftNavigationProvider>
    <TelemetryConsent enabled fieldEnabled={false}/>
    {actor === releaseIds.account && <button onClick={switchAccount}>Switch fixture account</button>}
    {content}
  </UnsavedDraftNavigationProvider></AppContext.Provider>;
}

export function mountReleaseFixture(releaseIds: FixtureIds) {
  createRoot(document.getElementById('root')!).render(<ReleaseFixture releaseIds={releaseIds}/>);
}
