import Link from 'next/link';
import {LibraryLink, PicksHero, PicksSearch} from '../../app/travel/PicksHero';
import {PicksGallery} from '../../app/travel/PicksGallery';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { articleLabels } from './article-labels.ts';
import { readingOf, readingsFor } from './catalogue-readings/server.ts';
import {ArchivedArticleNotice} from '../../app/integration/ArchivedArticleNotice';
import { discoveryLabels } from './localized-discovery-labels.ts';
import {
  DiscoveryLimit, discoveryHref, discoveryQuery, readDiscoveryCreators, readDiscoveryGuides, readDiscoveryMerchants,
  type DiscoveryGuide, type DiscoveryParams, type DiscoveryPath, type DiscoveryQuery,
} from './localized-discovery.ts';
import { contentLanguage, type PublicLanguage } from './public-language.ts';
import { publicRouteHref } from './public-routes.ts';

type Props = {
  locale: PublicLanguage;
  path: DiscoveryPath;
  searchParams: DiscoveryParams;
  embedded?: boolean;
};

export function localizedDiscoveryTitle(locale: PublicLanguage, path: DiscoveryPath): string {
  return discoveryLabels[locale].titles[path];
}

export function localizedDiscoveryDescription(locale: PublicLanguage, path: DiscoveryPath): string {
  const copy = discoveryLabels[locale];
  return path === '' ? copy.home.lead : copy[path].body;
}

function SearchForm({ locale, path, query, destinations }: {
  locale: PublicLanguage; path: DiscoveryPath; query: DiscoveryQuery;
  destinations: { slug: string; name: string; lang: string }[];
}) {
  const copy = discoveryLabels[locale];
  const target = path || 'explore';
  const label = copy[target].search;
  return <form role="search" aria-label={label} method="get" action={discoveryHref(locale, target)}
    className="k-form" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'end', gap: 12, marginBlock: 24 }}>
    <label style={{ flex: '1 1 15rem', minWidth: 0 }}>{label}
      <input name="q" type="search" defaultValue={query.q} maxLength={200}
        placeholder={target === 'explore' ? copy.explore.placeholder : undefined}/>
    </label>
    {path === 'explore' && <>
      {query.city && <label>{copy.explore.city}<input name="city" defaultValue={query.city} maxLength={80}/></label>}
      <label style={{ maxWidth: '100%' }}>{copy.explore.destinations}
        <select name="destination" defaultValue={query.destination}>
          <option value="">{copy.explore.allDestinations}</option>
          {query.destination && !destinations.some(item => item.slug === query.destination) &&
            <option value={query.destination} lang="">{query.destination}</option>}
          {destinations.map(item => <option key={item.slug} value={item.slug} lang={item.lang}>{item.name}</option>)}
        </select>
      </label>
      <label>{copy.explore.sort}
        <select name="sort" defaultValue={query.sort}>
          <option value="newest">{copy.explore.newest}</option>
          <option value="most-saved">{copy.explore.mostSaved}</option>
        </select>
      </label>
    </>}
    <button className="k-btn primary" type="submit">{path === '' ? label : copy.apply}</button>
    {(query.q || query.city || query.destination || query.sort !== 'newest') &&
      <Link className="k-text-btn" href={discoveryHref(locale, target)}>{copy.reset}</Link>}
  </form>;
}

function publishedText(locale: PublicLanguage, readings: Record<string, string>) {
  return (source: string) => {
    const text = readingOf(source, readings);
    return <span lang={text === source ? '' : contentLanguage(locale)}>{text}</span>;
  };
}

function GuideCard({ guide, locale, heading: Heading, renderText }: {
  guide: DiscoveryGuide; locale: PublicLanguage; heading: 'h2' | 'h3'; renderText: (source: string) => ReactNode;
}) {
  const href = publicRouteHref(locale, { kind: 'guide', reference: guide.id });
  return <li className="k-adventure-card">
    {guide.coverUrl && <div className="k-card-image"><img src={guide.coverUrl} alt="" loading="lazy"/></div>}
    <div className="k-card-body">
      <p className="k-location">{renderText(guide.city)}</p>
      <Heading><Link className="public-content-link" href={href}>{renderText(guide.title)}</Link></Heading>
      {guide.summary && <p style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
        {renderText(guide.summary)}
      </p>}
      <div className="k-card-bottom">
        {guide.currentHandle
          ? <Link className="public-content-link" lang="" href={publicRouteHref(locale, { kind: 'creator', handle: guide.currentHandle, page: 1 })}>
              @{guide.currentHandle}
            </Link>
          : guide.creatorHandle && <span lang="">@{guide.creatorHandle}</span>}
        {guide.savesCount > 0 && <span>{new Intl.NumberFormat(locale).format(guide.savesCount)} {discoveryLabels[locale].explore.saves}</span>}
      </div>
    </div>
  </li>;
}

function ProfileCard({ name, href, image, heading: Heading, children }: {
  name: ReactNode; href: string; image?: string | null; heading: 'h2' | 'h3'; children: ReactNode;
}) {
  return <li className="k-adventure-card"><div className="k-card-body">
    {image && <img src={image} alt="" width={64} height={64} loading="lazy" style={{ objectFit: 'contain' }}/>}
    <Heading><Link className="public-content-link" href={href}>{name}</Link></Heading>
    {children}
  </div></li>;
}

async function discoveryResults(locale: PublicLanguage, path: DiscoveryPath, query: DiscoveryQuery, heading: 'h2' | 'h3') {
  if (path === 'creators') {
    const { items, hasNext } = await readDiscoveryCreators(locale, query, process.env);
    const renderText = publishedText(locale, await readingsFor(locale, items));
    const format = new Intl.NumberFormat(locale);
    const cards = items.map(item =>
      <ProfileCard key={item.handle} heading={heading} name={item.name === item.handle ? <span lang="">{item.handle}</span> : renderText(item.name)} href={publicRouteHref(locale, { kind: 'creator', handle: item.handle, page: 1 })}>
        <p className="k-location" lang="">@{item.handle}</p>
        {item.bio && <p>{renderText(item.bio)}</p>}
        <p className="k-card-bottom">{discoveryLabels[locale].creators.count.replace('{count}', format.format(item.guideCount))}</p>
      </ProfileCard>);
    return { cards, hasNext, destinations: [], moreDestinations: false, query };
  }
  if (path === 'merchants') {
    const { items, hasNext } = await readDiscoveryMerchants(locale, query, process.env);
    const renderText = publishedText(locale, await readingsFor(locale, items));
    const cards = items.map(item =>
      <ProfileCard key={item.id} heading={heading} name={renderText(item.companyName)} image={item.logoUrl}
        href={publicRouteHref(locale, { kind: 'merchant', slug: item.slug })}>
        {item.city && <p className="k-location">{renderText(item.city)}</p>}
        {item.tagline && <p>{renderText(item.tagline)}</p>}
      </ProfileCard>);
    return { cards, hasNext, destinations: [], moreDestinations: false, query };
  }
  const { items, hasNext, destinations, moreDestinations, query: selected } = await readDiscoveryGuides(locale, path, query, process.env);
  const readings = await readingsFor(locale, [items, destinations]);
  const renderText = publishedText(locale, readings);
  const choices = destinations.map(({ slug, name }) => {
    const text = readingOf(name, readings);
    return { slug, name: text, lang: text === name ? '' : contentLanguage(locale) };
  });
  const picks = path === '' ? items.map(item => ({
    id: item.id, title: readingOf(item.title, readings), city: readingOf(item.city, readings),
    creator: item.currentHandle ? '@' + item.currentHandle : '', creatorHandle: item.currentHandle,
    cover: item.coverUrl,
  })) : undefined;
  const cards = items.map(guide => <GuideCard key={guide.id} guide={guide} locale={locale} heading={heading} renderText={renderText}/>);
  return { cards, picks, hasNext, destinations: choices, moreDestinations, query: selected };
}

function Pagination({ locale, path, query, hasNext }: {
  locale: PublicLanguage; path: DiscoveryPath; query: DiscoveryQuery; hasNext: boolean;
}) {
  const { prev, next, page } = articleLabels[locale].pagination;
  if (query.page === 1 && !hasNext) return null;
  return <nav className="k-collab-nav" aria-label={page}>
    {query.page > 1 && <Link rel="prev" href={discoveryHref(locale, path, query, query.page - 1)}>{prev}</Link>}
    <span aria-current="page">{page} {new Intl.NumberFormat(locale).format(query.page)}</span>
    {hasNext && query.page < 10_000 && <Link rel="next" href={discoveryHref(locale, path, query, query.page + 1)}>{next}</Link>}
  </nav>;
}

export async function LocalizedDiscovery({ locale, path, searchParams, embedded = false }: Props) {
  const requested = discoveryQuery(path, searchParams);
  if (!requested) notFound();
  const copy = discoveryLabels[locale];
  const outcome = await discoveryResults(locale, path, requested, path === '' || embedded ? 'h3' : 'h2')
    .catch((error: unknown) => error instanceof DiscoveryLimit ? 'limit' as const : null);
  const data = outcome === 'limit' ? null : outcome;
  const query = data?.query ?? requested;
  if (data && query.page > 1 && !data.cards.length) notFound();
  const Heading = embedded ? 'h2' : 'h1';
  const home = path === '';
  const heading = home ? copy.titles[''] : copy[path].heading;
  const intro = localizedDiscoveryDescription(locale, path);
  const form = <SearchForm locale={locale} path={path} query={query} destinations={data?.destinations ?? []}/>;
  let results: ReactNode;
  if (!data) {
    results = <p role="alert">{copy.unavailable}{' '}
      {outcome === 'limit' ? copy.refine : <a className="public-content-link" href={discoveryHref(locale, path, query)}>{copy.retry}</a>}
    </p>;
  } else if (data.cards.length) {
    results = <ul className="k-card-grid" role="list" style={{ listStyle: 'none', padding: 0, marginBlock: 20 }}>{data.cards}</ul>;
  } else {
    const empty = home ? copy.home.empty : query.q || query.city || query.destination ? copy[path].noMatch : copy[path].empty;
    results = <p role="status">{empty}</p>;
  }
  if (path === '') return <div className="k-home k-home-v2 picks-home" lang={contentLanguage(locale)}>
    <PicksHero locale={locale} explore={copy.explore.search} title={heading} intro={intro}>
      <PicksSearch locale={locale} label={copy.explore.search} placeholder={copy.explore.placeholder} submit={copy.explore.search} maxLength={200}/>
      <nav className="picks-hero-actions" aria-label={heading}>
        <Link href={discoveryHref(locale, 'creators')}>{copy.home.creators}</Link>
        <Link href={'/' + locale + '/destinations'}>{copy.home.destinations}</Link>
        <Link href={'/' + locale + '/articles'}>{copy.home.articles}</Link>
        <Link href={'/' + locale + '/sessions'}>{copy.home.sessions}</Link>
      </nav>
    </PicksHero>
    <section className="k-home-guides">
      <div className="k-section-title"><h2>{copy.home.featured}</h2>
        <Link className="k-text-btn" href={discoveryHref(locale, 'explore')}>{copy.home.seeAll}</Link>
      </div>
      {data && 'picks' in data && data.picks?.length ? <PicksGallery locale={locale} guides={data.picks}/> : results}
    </section>
    <div className="k-card-grid" style={{ marginTop: 40, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 18rem), 1fr))' }}>
      <section className="k-adventure-card k-card-body"><h2>{copy.home.creatorHeading}</h2><p>{copy.home.creatorBody}</p>
        <Link className="k-text-btn" href={'/' + locale + '/for-creators'}>{copy.home.forCreators}</Link>
      </section>
      <section className="k-adventure-card k-card-body"><h2>{copy.home.merchantHeading}</h2><p>{copy.home.merchantBody}</p>
        <div className="k-home-cta-row">
          <Link className="k-text-btn" href={discoveryHref(locale, 'merchants')}>{copy.merchants.heading}</Link>
          <Link className="k-text-btn" href={'/' + locale + '/for-business'}>{copy.home.forMerchants}</Link>
        </div>
      </section>
    </div>
  </div>;

  return <section className="k-page" aria-labelledby="discovery-heading" lang={contentLanguage(locale)}>
    <div className="k-page-heading"><div><Heading id="discovery-heading">{heading}</Heading><p>{intro}</p></div></div>
    {path === 'explore' && <LibraryLink locale={locale}/>}
    {path === 'explore' && searchParams.legacy === 'old-ramen' && <ArchivedArticleNotice locale={locale}/>}
    {form}
    {path === 'explore' && (outcome === 'limit' || data?.moreDestinations) &&
      <Link className="k-text-btn" href={'/' + locale + '/destinations'}>{copy.home.destinations}</Link>}
    {results}
    {data && <Pagination locale={locale} path={path} query={query} hasNext={data.hasNext}/>}
    {!embedded && path === 'creators' && <Link className="k-text-btn" href={'/' + locale + '/for-creators'}>{copy.home.forCreators}</Link>}
    {!embedded && path === 'merchants' && <Link className="k-text-btn" href={'/' + locale + '/for-business'}>{copy.merchants.info}</Link>}
  </section>;
}
