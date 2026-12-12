import { PublicAction } from '../public-actions/PublicAction';
import { PublishedReadingSwitch, PublishedText } from './catalogue-readings/PublishedText';
import Link from 'next/link';
import type {PublicCreator} from './public-creator';
import {publicLabels} from './public-labels.ts';

export function PublicCreatorContent({creator,locale,canEnquire=false}:{creator:PublicCreator;locale:string;canEnquire?:boolean}) {
 const labels=publicLabels(locale);if(!labels)throw Error('unsupported_public_language');
 const page=creator.page??1,profile=`/${locale}/c/${creator.handle}`;
 return <article className="k-page" aria-label={labels.creators.profileLabel}>
  {creator.avatarUrl&&<img src={creator.avatarUrl} alt="" width={96} height={96} loading="lazy" referrerPolicy="no-referrer" style={{width:96,height:96,borderRadius:'50%',objectFit:'cover'}}/>}
  <h1 lang=""><PublishedText>{creator.name}</PublishedText></h1>
  <PublishedReadingSwitch />
  {creator.bio&&<p lang="" style={{whiteSpace:'pre-wrap'}}><PublishedText>{creator.bio}</PublishedText></p>}
  <PublicAction action="creator_collab" available={canEnquire} locale={locale} targetId={creator.id} name={creator.name} />
  <h2>{labels.creators.guidesHeading}</h2>
  {creator.guides.length?<ul>{creator.guides.map(guide=><li key={guide.id}><Link className="public-content-link" lang="" href={`/${locale}/g/${guide.id}`}><PublishedText>{guide.title}</PublishedText></Link></li>)}</ul>:<p>{labels.creators.guidesEmpty}</p>}
  {(page>1||creator.hasMore)&&<nav aria-label={labels.creators.guidesHeading}>
   {page>1&&<Link className="public-content-link" href={`${profile}?page=${page-1}`}>{labels.creators.previous}</Link>}
   {creator.hasMore&&page<10000&&<Link className="public-content-link" href={`${profile}?page=${page+1}`}>{labels.creators.next}</Link>}
  </nav>}
  <Link className="public-content-link" href={`/${locale}/explore`}>{labels.creators.exploreGuides}</Link>
 </article>;
}
