import { cache, Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { Workbench } from "../../travel/Workbench";
import { gatedLegacyRoute, isKnownRoute } from "../../travel/routes";
import { fixtures } from "../../travel/model";
import type { Metadata } from "next";
import {publicEntryMetadata} from "../../../lib/seo/public-entry";
import {additionalPublicLanguage, localizedEntryPath, publicFilterSuffix} from '../../../lib/routing/localized-entries';
import {entryAlternates, LocalizedEntryContent, LocalizedEntryPage, PublicEntryFrame, localizedEntryMetadata} from '../../integration/LocalizedEntryPage';
import {PublicEntryLanguages} from '../../integration/PublicEntryLanguages';
import {actionAvailable} from '../../../lib/public-actions/policy';
import {currentActor} from '../../../lib/auth/actor';
import {capabilities} from '../../../lib/contracts/capabilities';
import {journeyMeasurementEnabled} from '../../../lib/journey-flow/consent';
import {readPublicGuidePage,guidePageMetadata} from '../../../lib/seo/guide-publication';
import {isGuideSlug,resolvePublishedGuideId} from '../../../lib/seo/legacy-guide';
import {readPublicCreator,creatorPageMetadata} from '../../../lib/seo/public-creator';
import {PublicCreatorContent} from '../../../lib/seo/PublicCreatorContent';
import {readPublicArticle} from '../../../lib/seo/public-article';
import {publicLanguage} from '../../../lib/seo/public-language';
import {readStarterTrip, type StarterTripResult} from '../../../lib/studio/starter-trip';
import {withGuideReadings, withPublishedReadings} from '../../../lib/seo/catalogue-readings/boundary';
import {localizedMetadataFields} from '../../../lib/seo/catalogue-readings/server';
import {shopNotesEnabled} from '../../../lib/walks/shop-notes';
import {readDistrictDay} from '../../../lib/walks/district-day';
import {DistrictDayLink} from '../../../lib/walks/DistrictSheet';
import {DestinationWalk, resolvedWalk} from '../../../lib/walks/DestinationWalk';
import {articlePlan} from '../../../lib/walks/plans';
import {PublicArticleContent} from '../../../lib/seo/PublicArticleContent';
import {articleCategories,articleListQuery,readArticleListing,type ArticleCategory} from '../../../lib/seo/article-listing';
import {PublicArticleListing,PublicArticlesHub} from '../../../lib/seo/PublicArticleListing';
import {articleLabels} from '../../../lib/seo/article-labels';
import {articlePageMetadata, isNativeArticle} from '../../../lib/seo/article-presentation';
import {PublicGuideContent} from '../../../lib/seo/PublicGuideContent';
import {ContentHonestyBadge} from '../../travel/ContentHonestyBadge';
import {BookingRequestPanel} from '../../travel/BookingRequestPanel';
import {parsePublicRoute,isPublicRouteNamespace,readLiveArticles,readLiveSessions,bareNamespaceIsPublicEntry} from '../../../lib/seo/public-routes';
import {readPublicExperience,readMerchantExperiences,experiencePageMetadata} from '../../../lib/seo/public-experiences';
import {readPublicMerchant,merchantPageMetadata} from '../../../lib/seo/public-merchants';
import {PublicExperienceContent} from '../../../lib/seo/PublicExperienceContent';
import {PublicMerchantContent} from '../../../lib/seo/PublicMerchantContent';
import {readPublicSessionDiscovery,readPublicSession,sessionIndexMetadata,sessionPageMetadata} from '../../../lib/seo/public-sessions';
import {PublicSessionsContent,PublicSessionContent,PublicSessionUnavailable} from '../../../lib/seo/PublicSessionContent';
import {readDestinationListing,readPublicDestination,destinationIndexMetadata,destinationPageMetadata} from '../../../lib/seo/public-destinations';
import {readDestinationRelated} from '../../../lib/seo/destination-related';
import {PublicDestinationIndex,PublicDestinationDetail,PublicDestinationUnavailable} from '../../../lib/seo/PublicDestinationContent';
import {serverClient} from '../../../lib/supabase/server';
import {connectedCatalogRedirect} from '../../../lib/catalog-results';
import {readPrivateTripHeading} from '../../../lib/trips/private-heading';
import{readPrivateMerchantEntry}from '../../../lib/merchants/private-entry';
import{readPrivateCreatorMissionEntry}from '../../../lib/creators/private-mission-entry';
import {parseAuthIntent,authPath} from '../../../lib/auth/auth-intent';
import {demoModeEnabled} from '../../../lib/demo-mode';
import {travellerPilotConfigured} from '../../../lib/pilot/traveller-config';
import {travellerTripIntentMode} from '../../../lib/pilot/traveller-request';
type Props = { params: Promise<{ locale: string; route?: string[] }>;searchParams?:Promise<Record<string,string|string[]|undefined>> };
const publishedGuide=cache(async(reference:string)=>{
 const id=isGuideSlug(reference)?await resolvePublishedGuideId(reference,process.env):reference;
 return id?readPublicGuidePage(id,process.env):null;
});
const publishedCreator=cache((handle:string,page=1)=>readPublicCreator(handle,process.env,fetch,page));
const publishedArticle=cache((category:string,slug:string,locale:string)=>readPublicArticle(category,slug,locale,process.env));
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, route = [] } = await params;
  if(route[0]==='articles'&&route.length===3) {
    const article=await publishedArticle(route[1],route[2],locale);
    if(!article)notFound();
    return articlePageMetadata(article);
  }
  if(readLiveArticles(route,process.env)){
    const language=publicLanguage(locale);if(!language||(route.length===2&&!Object.hasOwn(articleCategories,route[1])))notFound();
    const labels=articleLabels[language];return{title:route.length===2?labels.categories[route[1] as ArticleCategory]:labels.title,robots:{index:false,follow:false},alternates:{canonical:`https://kinnso-os.vercel.app/${language}/${route.join('/')}`}};
  }
  const publicRoute=parsePublicRoute(locale,route,new URLSearchParams());
  const gatedRoute=gatedLegacyRoute(route.join('/'));
  if(!publicRoute&&isPublicRouteNamespace(locale,route)&&!gatedRoute&&!bareNamespaceIsPublicEntry(locale,route,new URLSearchParams()))notFound();
  if(publicRoute?.kind==='experience') {
    const experience=await readPublicExperience(publicRoute.slug,process.env);
    if(!experience)notFound();
    return experiencePageMetadata(experience,locale);
  }
  if(publicRoute?.kind==='merchant') {
    const merchant=await readPublicMerchant(publicRoute.slug,process.env);
    if(!merchant)notFound();
    return merchantPageMetadata(await localizedMetadataFields(locale, merchant, ['companyName','tagline','city']), locale);
  }
  if(readLiveSessions(route,process.env)) return sessionIndexMetadata(locale);
  if(publicRoute?.kind==='session') {
    const session=await readPublicSession(publicRoute.slug,process.env);
    if(!session)notFound();
    return sessionPageMetadata(session,locale);
  }
  if(publicRoute?.kind==='destinations-index') return destinationIndexMetadata(locale);
  if(publicRoute?.kind==='destination') {
    const destination=await readPublicDestination(publicRoute.slug,process.env);
    if(!destination)notFound();
    return destinationPageMetadata(await localizedMetadataFields(locale, destination, ['name','description']), locale);
  }
  if(publicRoute?.kind==='creator') {
    const creator=await publishedCreator(publicRoute.handle,publicRoute.page);
    if(!creator)notFound();
    return creatorPageMetadata(await localizedMetadataFields(locale, creator, ['name','bio']), locale);
  }
  if(publicRoute?.kind==='guide') {
    const published=await publishedGuide(publicRoute.reference);
    if(!published)notFound();
    const display = published.kind === 'summary'
      ? await localizedMetadataFields(locale, published, ['title','summary'])
      : await localizedMetadataFields(locale, published, ['title']);
    const publication = published.publication && await localizedMetadataFields(locale, published.publication, ['summary']);
    return guidePageMetadata({...display, publication}, locale);
  }
  const entry = localizedEntryPath(route.join('/'));
  const additional = additionalPublicLanguage(locale);
  if (additional && entry !== null) return localizedEntryMetadata(additional, entry);
  if (locale !== 'en' && locale !== 'zh-HK') notFound();
  if (entry === 'agent') return localizedEntryMetadata(locale, entry);
  const alternates = entry === null ? undefined : entryAlternates(locale, entry);
  if(route.join('/')==='workroom/plan'){
    return {title:locale==='en'?'Plan with Studio':'用 Studio 規劃行程',robots:{index:false,follow:false}};
  }
  const entryMetadata=route[0]!=='demo'?publicEntryMetadata(route.join('/'),locale as 'en'|'zh-HK'):null;
  if(entryMetadata)return alternates ? {...entryMetadata, alternates} : entryMetadata;
  const guide = route[0]==='demo'&&route[1]==='g'?fixtures.find(g=>g.slug===route[2]):undefined;
  return {
    title: guide
      ? guide.title[locale === "en" ? "en" : "zh-HK"]
      : locale === "en"
        ? "Explore, plan & record"
        : "探索、規劃及記錄旅程",
    alternates,
    robots: { index: false, follow: false },
  };
}
export default async function Page({ params,searchParams }: Props) {
  const { locale, route = [] } = await params;
  const tripIntentMode = travellerTripIntentMode(process.env);
  function reading(content: React.ReactNode) {
    const language = publicLanguage(locale);
    if (!language) notFound();
    return <PublicEntryFrame locale={language}>{content}</PublicEntryFrame>;
  }
  if(route[0]==='articles'&&route.length===3){
    const language=publicLanguage(locale);if(!language)notFound();
    const article=await publishedArticle(route[1],route[2],locale);if(!article)notFound();
    if (isNativeArticle(article) || article.newsroom) {
      // Keep the archive and CSS modules out of standalone legacy page consumers.
      const {NativeArticle}: typeof import('./NativeArticle') = await import('./'.concat('NativeArticle'));
      return reading(<NativeArticle article={article} locale={language}/>);
    }
    const plan=route[1]==='destinations' ? articlePlan(article.slug,article.locale) : null;
    const district=article.locale==='zh-hk'?'west-kowloon':article.locale==='zh-tw'?'xinyi':null;
    const [result,day]=await Promise.all([plan ? resolvedWalk(plan) : null, district && route[1]==='destinations' ? readDistrictDay(district,process.env).catch(()=>null):null]);
    return reading(<main><PublicArticleContent article={article} locale={language}/>
      {day && [day.first,day.second].some(w=>w.article===article.slug) && <div className="k-page"><DistrictDayLink day={day}/></div>}
      {result?.state==='ready' && <div className="k-page"><DestinationWalk plan={result.walk}/></div>}
    </main>);
  }
  if(readLiveArticles(route,process.env)){
    const language=publicLanguage(locale);if(!language)notFound();
    if(route.length===1){
      const sections=await Promise.all((Object.keys(articleCategories) as ArticleCategory[]).map(async category=>{
        const listing=await readArticleListing(language,category,articleListQuery(new URLSearchParams()),process.env,fetch,6);if(!listing)notFound();return{category,listing};
      }));return reading(<PublicArticlesHub locale={language} sections={sections}/>);
    }
    if(!Object.hasOwn(articleCategories,route[1]))notFound();
    const params=new URLSearchParams();for(const[key,value]of Object.entries(await searchParams??{})){if(Array.isArray(value))value.forEach(item=>params.append(key,item));else if(value!==undefined)params.append(key,value);}
    let query;try{query=articleListQuery(params);}catch{notFound();}
    const listing=await readArticleListing(language,route[1],query,process.env);if(!listing||(listing.page>1&&!listing.items.length))notFound();
    return reading(<PublicArticleListing locale={language} category={route[1] as ArticleCategory} listing={listing}/>);
  }
  const entryQuery=await searchParams??{};
  const publicQuery=new URLSearchParams();
  for(const[key,value]of Object.entries(entryQuery)){if(Array.isArray(value))value.forEach(item=>publicQuery.append(key,item));else if(value!==undefined)publicQuery.append(key,value);}
  const publicRoute=parsePublicRoute(locale,route,publicQuery);
  const gatedRoute=gatedLegacyRoute(route.join('/'));
  if(!publicRoute&&isPublicRouteNamespace(locale,route)&&!gatedRoute&&!bareNamespaceIsPublicEntry(locale,route,publicQuery))notFound();
  if(publicRoute?.kind==='experience') {
    const experience=await readPublicExperience(publicRoute.slug,process.env);
    if(!experience)notFound();
    return reading(<PublicExperienceContent experience={experience} locale={locale}/>);
  }
  if(publicRoute?.kind==='merchant') {
    const merchant=await readPublicMerchant(publicRoute.slug,process.env);
    if(!merchant)notFound();
    const experiences=await readMerchantExperiences(merchant.id,process.env);
    return reading(await withPublishedReadings(locale, [merchant, experiences], <PublicMerchantContent canEnquire={actionAvailable('merchant_contact', process.env)} locale={locale} merchant={merchant} experiences={experiences}/>));
  }
  if(readLiveSessions(route,process.env)) {
    const discovery=await readPublicSessionDiscovery(process.env);
    return reading(<PublicSessionsContent locale={locale} discovery={discovery}/>);
  }
  if(publicRoute?.kind==='session') {
    let session;
    try {
      session=await readPublicSession(publicRoute.slug,process.env);
    } catch {
      return reading(<PublicSessionUnavailable locale={locale}/>);
    }
    if(!session)notFound();
    return reading(<PublicSessionContent locale={locale} session={session}/>);
  }
  if(publicRoute?.kind==='destinations-index') {
    const plan=null;
    const walkRead=plan ? resolvedWalk(plan) : null;
    let listing;
    try {
      listing=await readDestinationListing(publicRoute.page,process.env);
    } catch {
      const result=await walkRead;
      return reading(<PublicDestinationUnavailable locale={locale} index={publicRoute.page === 1} walk={result?.state==='ready'?result.walk:undefined}/>);
    }
    if(publicRoute.page>1&&!listing.items.length)notFound();
    const result=await walkRead;
    return reading(await withPublishedReadings(locale, listing.items, <PublicDestinationIndex walk={result?.state==='ready'?result.walk:undefined} locale={locale} page={listing.page} hasNext={listing.hasNext} destinations={listing.items}/>));
  }
  if(publicRoute?.kind==='destination') {
    let destination;
    try {
      destination=await readPublicDestination(publicRoute.slug,process.env);
    } catch {
      return reading(<PublicDestinationUnavailable locale={locale}/>);
    }
    if(!destination)notFound();
    const [related,day]=await Promise.all([readDestinationRelated(destination,locale,process.env),readDistrictDay(publicRoute.slug,process.env).catch(()=>null)]);
    return reading(await withPublishedReadings(locale, [destination, related], <><PublicDestinationDetail locale={locale} destination={destination} related={related}/>{day&&day.locale===locale.toLowerCase()&&<div className="k-page"><DistrictDayLink day={day}/></div>}</>));
  }
  if(publicRoute?.kind==='creator') {
    const creator=await publishedCreator(publicRoute.handle,publicRoute.page);
    if(!creator)notFound();
    if(publicRoute.page>1&&!creator.guides.length)notFound();
    return reading(await withPublishedReadings(locale, creator, <main><PublicCreatorContent canEnquire={actionAvailable('creator_collab', process.env)} creator={creator} locale={locale}/></main>));
  }
  if(publicRoute?.kind==='guide') {
    const tripGuideMatchingEnabled = process.env.KINNSO_TRIP_GUIDE_MATCHING_ENABLED === 'true';
    const journeyEnabled = journeyMeasurementEnabled(process.env);
    const guide=await publishedGuide(publicRoute.reference);
    if(!guide)notFound();
    if(isGuideSlug(publicRoute.reference))redirect(`/${locale}/g/${guide.id}`);
    if(guide.kind==='itinerary'&&['en','zh-HK'].includes(locale)){
      const actor=await currentActor();
      return withGuideReadings(locale, guide, <Suspense fallback={<main className="k-page">{locale === 'en' ? 'Loading Kinnso…' : '正在載入 Kinnso…'}</main>}><Workbench key={locale+'g/'+guide.id} locale={locale as 'en'|'zh-HK'} path={'g/'+guide.id} mode={capabilities(process.env).trips.mode} actor={actor} publicGuide={guide} journeyFlowEnabled={journeyEnabled} tripGuideMatchingEnabled={tripGuideMatchingEnabled} tripIntentMode={tripIntentMode} features={{catalog:capabilities(process.env).catalog.mode==='connected',trips:capabilities(process.env).trips.mode==='connected',media:capabilities(process.env).mediaUpload.mode==='connected',sharing:capabilities(process.env).sharing.mode==='connected',shareRecovery:capabilities(process.env).shareRecovery.mode==='connected',creator:capabilities(process.env).creator.mode==='connected',ops:capabilities(process.env).ops.mode==='connected',pilot:capabilities(process.env).pilot.mode==='connected',merchant:capabilities(process.env).merchant.mode==='connected',notifications:capabilities(process.env).notifications.mode==='connected',agent:capabilities(process.env).agent.mode==='connected',telemetry:capabilities(process.env).telemetry.mode==='connected',fieldMetrics:process.env.KINNSO_ENVIRONMENT!=='local'&&process.env.KINNSO_SYNTHETIC_RUN!=='true'&&!actor?.roles.includes('ops')}}/></Suspense>);
    }
    return reading(await withGuideReadings(locale, guide, <main><ContentHonestyBadge guideId={guide.id} locale={locale}/><PublicGuideContent guide={guide} locale={locale} journeyMeasurementEnabled={journeyEnabled}/><BookingRequestPanel guideId={guide.id} locale={locale} matchingHandoff={tripGuideMatchingEnabled} measurementEnabled={journeyEnabled}/></main>));
  }
  const demo=route[0]==='demo';
  const path = (demo?route.slice(1):route).join("/");
  const entry = demo ? null : localizedEntryPath(path);
  const additional = additionalPublicLanguage(locale);
  if (additional && entry !== null) return <LocalizedEntryPage locale={additional} path={entry} query={entryQuery}/>;
  if (
    !["en", "zh-HK"].includes(locale) ||
    (!["library", "workspace", "admin"].includes(path) &&
      !isKnownRoute(path) && !(!demo && path === "pilot") && !(route[0]==='g'&&route.length===2&&!demo&&(/^g\/[0-9a-f-]{36}$/i.test(path)||isGuideSlug(route[1])))) ||
    (demo && path === 'workroom/plan') ||
    path.startsWith("legacy/")
  )
    notFound();
  if (demo && !demoModeEnabled(process.env)) redirect(`/${locale}`);
  if (!demoModeEnabled(process.env) && (path === "demo-lab" || path === "offers/demo-offer-hk")) notFound();
  const catalogTarget = connectedCatalogRedirect(locale, path, demo, entryQuery);
  if (catalogTarget) redirect(catalogTarget);
  const starterRequest = path === 'workroom/plan' && publicQuery.has('starter') &&
    [...publicQuery.keys()].every(key => key === 'starter' || key === 'lang');
  const starterLanguage = starterRequest && typeof entryQuery.lang === 'string' ? publicLanguage(entryQuery.lang) : null;
  const starterTrip: StarterTripResult | undefined = starterRequest
    ? publicQuery.size === 2 && typeof entryQuery.starter === 'string' && starterLanguage
      ? await readStarterTrip(entryQuery.starter, starterLanguage, process.env)
      : {status:'absent'}
    : undefined;
  // Render the first public listing with the document. Filtered searches and
  // pagination stay client-driven so an in-progress search remains responsive.
  const [actor, initialCatalog, studioTripIntent] = await Promise.all([
    demo ? null : currentActor(),
    !demo && path === 'explore' && !publicQuery.size
      ? import('../../../lib/catalog').then(({localizedCatalog}) => localizedCatalog(publicQuery, process.env, publicLanguage(locale)))
      : undefined,
    !starterRequest && path === 'workroom/plan' && publicQuery.size > 0 && process.env.KINNSO_TRIP_INTENT_LOOP_ENABLED === 'true'
      ? import('../../../lib/pilot/traveller-request').then(({readTravellerPilotStudioIntent}) =>
        readTravellerPilotStudioIntent(publicQuery, locale as 'en'|'zh-HK', process.env))
      : null,
  ]);
  const pilotStudioIntent = studioTripIntent !== null && travellerPilotConfigured(process.env);
  const visibleStudioTripIntent = pilotStudioIntent && !actor ? null : studioTripIntent;
  // Invitation pages handle their own signed-out flow without forwarding
  // a private invitation fragment to the sign-in route.
  if (!demo && !actor && !['merchant/invitation','ops/accept-invite'].includes(path) && /^(?:(?:studio|merchant|ops)(?:\/|$)|merchants\/dashboard(?:\/|$)|admin$)/.test(path)) {
    const next = `/${locale}/${path}${publicQuery.size?'?'+publicQuery:''}`;
    redirect(authPath(parseAuthIntent(new URLSearchParams({next}),locale),'sign-in'));
  }
  if (!demo && !actor && ['requests','inbox','saved','bookmarks','account/data'].includes(path)) {
    const next = `/${locale}/${path}${publicQuery.size?'?'+publicQuery:''}`;
    redirect(authPath(parseAuthIntent(new URLSearchParams({next}),locale),'sign-in'));
  }
  const canReadStarters = !demo &&
    (locale === 'en' || locale === 'zh-HK') &&
    actor?.roles.includes('creator') && capabilities(process.env).creator.mode === 'connected';
  const starterShelf = canReadStarters && (path === 'studio' || path === 'studio/guides')
    ? await import('./'.concat('StarterShelf')).then(({ renderStarterShelf }: typeof import('./StarterShelf')) => renderStarterShelf(locale))
    : undefined;
  const guideEditor = path === 'studio/guides/new' ||
    /^studio\/guides\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/edit$/.test(path);
  const starterCoverage = canReadStarters && guideEditor
    ? await import('./'.concat('StarterShelf')).then(({ readStarterCoverageRoutes }: typeof import('./StarterShelf')) => readStarterCoverageRoutes())
    : undefined;
  const requestedCompany=typeof entryQuery?.company==='string'?entryQuery.company:null;
  const merchantEntry=!demo&&actor&&path==='merchant'&&capabilities(process.env).merchant.mode==='connected'
    ?await readPrivateMerchantEntry(await serverClient(),actor.id,requestedCompany):null;
  const creatorMissionEntry=!demo&&actor&&route[0]==='studio'&&route[1]==='missions'&&route.length===3&&capabilities(process.env).creator.mode==='connected'
    ?await readPrivateCreatorMissionEntry(await serverClient(),actor.id,route[2]):null;
  const tripHeading=!demo&&actor&&route[0]==='trips'&&route.length===2&&capabilities(process.env).trips.mode==='connected'
    ?await readPrivateTripHeading(await serverClient(),actor.id,route[1]):null;
  return (
    <Suspense fallback={<main className="k-page">
      {locale==='en'?'Loading Kinnso…':'正在載入 Kinnso…'}
      {path==='workspace'&&<noscript><p><a href={`/${locale}/studio`}>{locale==='en'?'Creator workspace':'創作者工作區'}</a></p></noscript>}
      {starterShelf&&<noscript>{starterShelf}</noscript>}
    </main>}>
      <Workbench
        key={locale + path}
        locale={locale as "en" | "zh-HK"}
        path={path}
        mode={demo?'demo':capabilities(process.env).trips.mode}
        actor={actor}
        initialCatalog={initialCatalog}
        publicEntryLanguages={entry === null ? undefined : <PublicEntryLanguages
          locale={locale as 'en'|'zh-HK'} path={entry} suffix={publicFilterSuffix(entry, entryQuery)}/>}
        publicEntryContent={entry !== null && entry !== '' && entry !== 'explore' &&
          (!['creators','merchants'].includes(entry) || capabilities(process.env).catalog.mode === 'connected')
          ? <LocalizedEntryContent locale={locale as 'en'|'zh-HK'} path={entry} query={entryQuery} embedded/> : undefined}
        studioTripIntent={visibleStudioTripIntent}
        studioTripIntentActorId={pilotStudioIntent ? actor?.id ?? null : null}
        starterTrip={starterTrip}
        starterPresentationLocale={starterRequest && publicQuery.size === 2 && typeof entryQuery.starter === 'string' && starterLanguage === 'ja' ? 'ja' : undefined}
        journeyFlowEnabled={journeyMeasurementEnabled(process.env)}
        tripGuideMatchingEnabled={process.env.KINNSO_TRIP_GUIDE_MATCHING_ENABLED === 'true'}
        tripIntentMode={tripIntentMode}
        tripHeading={tripHeading}
        merchantEntry={merchantEntry}
        creatorMissionEntry={creatorMissionEntry}
        starterShelf={starterShelf}
        {...(starterCoverage && { starterCoverage })}
        features={{demo:demoModeEnabled(process.env),walkNotes:shopNotesEnabled(process.env),conversation:capabilities(process.env).conversation.mode==='connected',creatorBriefHandoff:capabilities(process.env).creatorBriefHandoff.mode==='connected',catalog:capabilities(process.env).catalog.mode==='connected',trips:capabilities(process.env).trips.mode==='connected',media:capabilities(process.env).mediaUpload.mode==='connected',sharing:capabilities(process.env).sharing.mode==='connected',shareRecovery:capabilities(process.env).shareRecovery.mode==='connected',creator:capabilities(process.env).creator.mode==='connected',ops:capabilities(process.env).ops.mode==='connected',pilot:capabilities(process.env).pilot.mode==='connected',pilotInterest:capabilities(process.env).pilotInterest.mode==='connected',merchant:capabilities(process.env).merchant.mode==='connected',notifications:capabilities(process.env).notifications.mode==='connected',agent:capabilities(process.env).agent.mode==='connected',telemetry:capabilities(process.env).telemetry.mode==='connected',fieldMetrics:process.env.KINNSO_ENVIRONMENT!=='local'&&process.env.KINNSO_SYNTHETIC_RUN!=='true'&&!actor?.roles.includes('ops')}}
      />
    </Suspense>
  );
}
