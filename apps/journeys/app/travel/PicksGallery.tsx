'use client';

import Link from 'next/link';
import {getImageProps} from 'next/image';
import {useState} from 'react';
import type {PublicLanguage} from '../../lib/seo/public-language';

type Pick = {
  id: string;
  title: string;
  city: string;
  cover: string | null;
  creator: string;
  creatorHandle: string | null;
};

const copy: Record<PublicLanguage, {all: string; filter: string; route: string}> = {
  en: {all:'All', filter:'Filter by destination', route:'Travel guide'},
  'zh-HK': {all:'全部', filter:'按目的地篩選', route:'旅遊攻略'},
  'zh-tw': {all:'全部', filter:'依目的地篩選', route:'旅遊指南'},
  'zh-cn': {all:'全部', filter:'按目的地筛选', route:'旅行攻略'},
  ja: {all:'すべて', filter:'目的地で絞り込む', route:'旅行ガイド'},
  ko: {all:'전체', filter:'여행지별로 보기', route:'여행 가이드'},
  th: {all:'ทั้งหมด', filter:'กรองตามจุดหมาย', route:'คู่มือท่องเที่ยว'},
};

const cityPhotos = [
  {cities: ['Hong Kong','香港','홍콩','ฮ่องกง'], photo:'westKowloon'},
  {cities: ['Kyoto','京都','교토','เกียวโต'], photo:'kyoto'},
  {cities: ['Singapore','新加坡','シンガポール','싱가포르','สิงคโปร์'], photo:'singapore'},
  {cities: ['Tokyo','東京','东京','도쿄','โตเกียว'], photo:'tokyo'},
  {cities: ['Seoul','首爾','首尔','ソウル','서울','โซล'], photo:'seoul'},
  {cities: ['Lisbon','里斯本','リスボン','리스본','ลิสบอน'], photo:'lisbon'},
];

export function cityPhoto(city: string): string | null {
  const place = cityPhotos.find(({cities}) => cities.includes(city));
  return place ? '/photos/' + place.photo + '.jpg' : null;
}

const demoHandles = new Set([
  'pilot-centralmidlevels', 'pilot-dadaocheng', 'pilot-marinabay', 'pilot-zhhk', 'pilot-zhtw',
]);

function destinationRank(city: string) {
  const index = cityPhotos.findIndex(place => place.cities.includes(city));
  return index === -1 ? cityPhotos.length : index;
}

function PickPhoto({guide}: {guide: Pick}) {
  const [failedCover, setFailedCover] = useState<string | null>(null);
  const fallback = cityPhoto(guide.city);
  const src = guide.cover && !failedCover ? guide.cover : fallback;
  if (!src) return <span className="picks-place">{guide.city}</span>;
  const localPhoto = src === fallback && failedCover !== fallback
    ? getImageProps({src, alt:'', width:600, height:364, quality:50,
        sizes:'(max-width: 530px) 100vw, (max-width: 760px) 50vw, (max-width: 1312px) 33vw, 400px'}).props
    : undefined;
  return <img alt="" sizes={localPhoto?.sizes} srcSet={localPhoto?.srcSet} src={src}
    width="600" height="364" loading="lazy" onError={() => setFailedCover(src)}/>;
}

export function PicksGallery({locale, guides}: {locale: PublicLanguage; guides: Pick[]}) {
  const [city, setCity] = useState('');
  const labels = copy[locale];
  // Use the current public projection. Keep demonstration records in Explore, outside the featured collection.
  const featured = guides.filter(guide => !demoHandles.has(guide.creatorHandle ?? ''))
    .sort((a, b) => destinationRank(a.city) - destinationRank(b.city)).slice(0, 6);
  if (!featured.length) return <Link className="k-btn" href={'/' + locale + '/explore'}>{labels.route}</Link>;
  const cities = Array.from(new Set(featured.map(item => item.city).filter(Boolean)));
  const active = cities.includes(city) ? city : '';
  const visible = active ? featured.filter(item => item.city === active) : featured;
  return <>
    {cities.length > 1 && <div className="picks-filters" role="group" aria-label={labels.filter}>
      {['', ...cities].map(value => <button key={value} type="button" aria-pressed={value === active}
        onClick={() => setCity(value)}>{value || labels.all}</button>)}
    </div>}
    <div className="picks-grid" aria-live="polite">
      {visible.map(guide => <article key={guide.id} className="picks-card" lang="">
        <Link className="picks-guide-link" href={'/' + locale + '/g/' + encodeURIComponent(guide.id)} aria-label={guide.title}>
          <div className="picks-image">
            <PickPhoto guide={guide}/>
            <span className="picks-kind" lang={locale}>
              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3ZM9 3v15M15 6v15"/>
              </svg>
              {labels.route}
            </span>
          </div>
          <p className="picks-city">{guide.city}</p>
          <h3>{guide.title}</h3>
        </Link>
        {guide.creator && <div className="picks-byline">
          <span aria-hidden="true">{Array.from(guide.creator)[0]}</span>
          {guide.creatorHandle && /^[a-z0-9][a-z0-9_.-]{0,79}$/i.test(guide.creatorHandle)
            ? <Link href={'/' + locale + '/c/' + guide.creatorHandle}>{guide.creator}</Link>
            : guide.creator}
        </div>}
      </article>)}
    </div>
  </>;
}
