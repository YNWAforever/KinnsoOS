import { PublishedReadingSwitch, PublishedText } from './catalogue-readings/PublishedText';
import Link from 'next/link';
import { DestinationWalk, DestinationWalkEntry } from '../walks/DestinationWalk';
import type { DestinationWalkSection } from '../walks/destination-walks.ts';
import { WalkTripAdoption } from '../walks/WalkTripAdoption';
import type { Walk } from '../walks/plans';
import { enabledPilotPlans } from '../walks/plans';
import type { DestinationRelated, Section } from './destination-related.ts';
import { publicLabels } from './public-labels.ts';
import { publicLanguage } from './public-language.ts';
import type { PublicDestination } from './public-destinations.ts';

function SectionUnavailable({ message }: { message: string }) {
  return <p role="alert">{message}</p>;
}

function Cards<T>({
  section,
  unavailable,
  render,
}: {
  section: Section<T>;
  unavailable: string;
  render: (item: T) => React.ReactNode;
}) {
  if (section.status === 'unavailable') return <SectionUnavailable message={unavailable} />;
  if (section.status === 'ready') return <ul>{section.items.map((item, index) => <li key={index}>{render(item)}</li>)}</ul>;
  return null;
}

function WalkSection({ walk, heading, unavailable }: { walk: DestinationWalkSection; heading: string; unavailable: string }) {
  if (walk.status === 'omitted' || walk.status === 'empty') return null;
  return <section><h2>{heading}</h2>
    {walk.status === 'ready'
      ? <>{walk.walks.map(item => <div key={item.id}><DestinationWalk plan={item} walkHref={`/${publicLanguage(item.locale)}/walks/${item.id}`} /><WalkTripAdoption walk={item} flowId={crypto.randomUUID()} /></div>)}</>
      : <p role="alert">{unavailable}</p>}
  </section>;
}

function RelatedSection<T>({
  heading,
  section,
  unavailable,
  render,
}: {
  heading: string;
  section: Section<T>;
  unavailable: string;
  render: (item: T) => React.ReactNode;
}) {
  if (section.status === 'empty' || section.status === 'omitted') return null;
  return <section><h2>{heading}</h2><Cards section={section} unavailable={unavailable} render={render}/></section>;
}

export function PublicDestinationIndex({
  locale,
  page,
  hasNext,
  destinations,
  walk,
}: {
  locale: string;
  page: number;
  hasNext: boolean;
  destinations: PublicDestination[];
  walk?: Walk;
}) {
  const labels = publicLabels(locale);
  if (!labels) throw new Error('unsupported_public_language');
  const routeCount = enabledPilotPlans().length;
  return (
    <main className="k-page">
      <p>{labels.destinations.eyebrow}</p>
      <h1>{labels.destinations.title}</h1>
      <PublishedReadingSwitch />
      <p>{labels.destinations.body}</p>
      {walk && <DestinationWalkEntry plan={walk} />}
      {(publicLanguage(locale) === 'zh-HK' || publicLanguage(locale) === 'zh-tw') &&
        <Link className="k-btn" href={`/${locale}/walks`}>我的路線{routeCount > 0 ? ` · ${routeCount} 條路線` : ''}</Link>}
      {destinations.length ? (
        <ul>
          {destinations.map(destination => (
            <li key={destination.slug} lang="">
              <Link href={`/${locale}/destinations/${encodeURIComponent(destination.slug)}`}>
                {destination.heroImageUrl && <img src={destination.heroImageUrl} alt="" loading="lazy" style={{ maxWidth: '100%', height: 'auto' }} />}
                <h2><PublishedText>{destination.name}</PublishedText></h2>
              </Link>
              {destination.description && <p><PublishedText>{destination.description}</PublishedText></p>}
              <p lang={locale}>
                {destination.guideCount > 0 && labels.destinations.guideCount(destination.guideCount)}
                {destination.guideCount > 0 && destination.experienceCount > 0 && ' · '}
                {destination.experienceCount > 0 && labels.destinations.experienceCount(destination.experienceCount)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p>{labels.destinations.empty}</p>
      )}
      <nav aria-label={labels.common.page}>
        {page > 1 && <Link href={`/${locale}/destinations${page - 1 > 1 ? `?page=${page - 1}` : ''}`}>{labels.common.previous}</Link>}
        <span> {labels.common.page} {page} </span>
        {hasNext && <Link href={`/${locale}/destinations?page=${page + 1}`}>{labels.common.next}</Link>}
      </nav>
    </main>
  );
}

export function PublicDestinationUnavailable({ locale, index = false, walk }: { locale: string; index?: boolean; walk?: Walk }) {
  const labels = publicLabels(locale);
  if (!labels) throw new Error('unsupported_public_language');
  return <main className="k-page">{index && <><h1>{labels.destinations.title}</h1>{walk && <DestinationWalkEntry plan={walk} />}</>}<p role="alert">{labels.common.unavailable}</p><a href={`/${locale}/destinations`}>{labels.common.retry}</a></main>;
}

export function PublicDestinationDetail({
  locale,
  destination,
  related,
}: {
  locale: string;
  destination: PublicDestination;
  related: DestinationRelated;
}) {
  const labels = publicLabels(locale);
  if (!labels) throw new Error('unsupported_public_language');
  return (
    <main className="k-page">
      <nav aria-label={labels.destinations.eyebrow}><Link href={`/${locale}/destinations`}>{labels.destinations.eyebrow}</Link></nav>
      <article lang="">
        {destination.heroImageUrl && <img src={destination.heroImageUrl} alt={destination.name} loading="lazy" style={{ maxWidth: '100%', height: 'auto' }} />}
        <h1><PublishedText>{destination.name}</PublishedText></h1>
        <PublishedReadingSwitch />
        {destination.description && <p><PublishedText>{destination.description}</PublishedText></p>}
      </article>
      <WalkSection walk={related.walk} heading={labels.destinations.walkHeading} unavailable={labels.destinations.walkUnavailable} />
      <RelatedSection heading={labels.destinations.guidesHeading} section={related.guides} unavailable={labels.common.unavailable} render={guide => (
          <Link className="public-content-link" href={`/${locale}/g/${guide.id}`} lang=""><PublishedText>{guide.title}</PublishedText></Link>
        )} />
      <RelatedSection heading={labels.destinations.experiencesHeading} section={related.experiences} unavailable={labels.common.unavailable} render={experience => (
          <Link className="public-content-link" href={`/${locale}/experiences/${encodeURIComponent(experience.slug)}`} lang="">{experience.title}</Link>
        )} />
      <RelatedSection heading={labels.destinations.articlesHeading} section={related.articles} unavailable={labels.common.unavailable} render={article => (
          article.canOpen ? <Link className="public-content-link" href={article.href} lang={locale}>{article.title}</Link> : <span lang="">{article.title}</span>
        )} />
      <RelatedSection heading={labels.destinations.sessionsHeading} section={related.sessions} unavailable={labels.common.unavailable} render={session => (
            <Link className="public-content-link" href={`/${locale}/sessions/${encodeURIComponent(session.slug)}`} lang="">{session.title}</Link>
          )} />
    </main>
  );
}
