import {getImageProps} from 'next/image';
import Link from 'next/link';
import type {ReactNode} from 'react';
import type {PublicLanguage} from '../../lib/seo/public-language';

export function PicksWordmark() {
  return <><img src="/kinnso-logo.svg" width="111" height="28" alt="Kinnso"/><b>Picks</b></>;
}

const places: Record<PublicLanguage, string> = {
  en: 'Places', 'zh-HK': '世界景點庫', 'zh-tw': '世界景點庫', 'zh-cn': '世界景点库',
  ja: 'スポット', ko: '세계 명소', th: 'สถานที่ทั่วโลก',
};

export function LibraryLink({locale}: {locale: PublicLanguage}) {
  return <Link prefetch={false} className="picks-library-link" href={'/' + locale + '/places'}>
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7">
      <path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2Zm6-2v16m6-14v16"/>
    </svg>
    {places[locale]}
  </Link>;
}

const captions: Record<PublicLanguage, {section: string; photo: string}> = {
  en: {section: 'Creator picks', photo: 'Hong Kong at night'},
  'zh-HK': {section: '創作者精選', photo: '香港 · 街頭夜景'},
  'zh-tw': {section: '創作者精選', photo: '香港 · 街頭夜景'},
  'zh-cn': {section: '创作者精选', photo: '香港 · 街头夜景'},
  ja: {section: 'クリエイターのおすすめ', photo: '香港の夜'},
  ko: {section: '크리에이터 추천', photo: '홍콩의 밤'},
  th: {section: 'ครีเอเตอร์แนะนำ', photo: 'ฮ่องกงยามค่ำคืน'},
};

type HeroProps = {
  locale: PublicLanguage;
  explore: string;
  title: string;
  intro: string;
  children: ReactNode;
};

export function PicksHero({locale, explore, title, intro, children}: HeroProps) {
  const caption = captions[locale];
  const {props: photo} = getImageProps({
    src:'/photos/hongKong.jpg', alt:'', width:1200, height:800, quality:50,
    sizes:'(max-width: 1312px) 100vw, 1240px', loading:'eager', fetchPriority:'high',
  });
  return <>
    <div className="picks-crumb">
      <Link href={'/' + locale + '/explore'}>{explore}</Link>
      <span aria-hidden="true">›</span>{caption.section}
      <LibraryLink locale={locale}/>
    </div>
    <section className="picks-hero">
      <div className="picks-photograph" aria-hidden="true">
        <img {...photo} alt=""/>
      </div>
      <div className="picks-hero-text">
        <div className="picks-eyeline">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="3" y="7" width="18" height="14" rx="3"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M8 11v6M16 11v6"/>
          </svg>
          Kinnso Picks
        </div>
        <h1>{title}</h1>
        <p>{intro}</p>
        {children}
      </div>
      <small className="picks-photo-label">{caption.photo}</small>
    </section>
  </>;
}

export function PicksSearch({locale, label, placeholder, submit, maxLength}: {
  locale: PublicLanguage; label: string; placeholder: string; submit: string; maxLength: number;
}) {
  return <form method="get" action={'/' + locale + '/explore'} role="search" className="picks-search">
    <label>
      <span className="sr-only">{label}</span>
      <svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
        <circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>
      </svg>
      <input type="search" name="q" maxLength={maxLength} placeholder={placeholder}/>
    </label>
    <button type="submit" className="k-btn primary">{submit}</button>
  </form>;
}
