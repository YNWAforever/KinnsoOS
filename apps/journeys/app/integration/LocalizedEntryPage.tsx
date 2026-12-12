import Link from 'next/link';
import {PicksWordmark} from '../travel/PicksHero';
import type {Metadata} from 'next';
import type {ReactNode} from 'react';
import {LocalizedDiscovery, localizedDiscoveryDescription, localizedDiscoveryTitle} from '../../lib/seo/LocalizedDiscovery';
import {LocalizedInformation, localizedInformationDescription, localizedInformationTitle} from '../../lib/seo/LocalizedInformation';
import {CONSOLIDATED_ORIGIN, migrationRobots} from '../../lib/seo/migration-policy';
import {contentLanguage, publicLanguages, type PublicLanguage} from '../../lib/seo/public-language';
import {
  isDiscoveryPath, localizedEntryHref, publicFilterSuffix, type AdditionalPublicLanguage,
  type LocalizedEntryPath, type PublicEntryQuery,
} from '../../lib/routing/localized-entries';
import {PublicEntryLanguages} from './PublicEntryLanguages';

type Navigation = {
  skip: string; home: string; navigation: string; explore: string; creators: string; merchants: string;
  agent: string; about: string; contact: string; 'for-creators': string; 'for-business': string; 'legal/creator-terms': string;
};

const navigation: Record<PublicLanguage, Navigation> = {
  en: {skip: 'Skip to content', home: 'Home', navigation: 'Main navigation', explore: 'Explore', creators: 'Creators',
    merchants: 'Merchants', agent: 'Travel agent', about: 'About', contact: 'Contact',
    'for-creators': 'For creators', 'for-business': 'For business', 'legal/creator-terms': 'Creator terms'},
  'zh-HK': {skip: '跳至內容', home: '主頁', navigation: '主導航', explore: '探索路線', creators: '創作者',
    merchants: '合作商戶', agent: '旅遊助手', about: '關於我們', contact: '聯絡我們',
    'for-creators': '創作者合作', 'for-business': '商戶合作', 'legal/creator-terms': '創作者條款'},
  ja: {skip: '本文へ移動', home: 'ホーム', navigation: 'メインナビゲーション', explore: 'ガイドを探す', creators: 'クリエイター',
    merchants: '加盟店', agent: '旅行エージェント', about: 'KINNSOについて', contact: 'お問い合わせ',
    'for-creators': 'クリエイターの方へ', 'for-business': '事業者の方へ', 'legal/creator-terms': 'クリエイター規約'},
  ko: {skip: '본문으로 바로가기', home: '홈', navigation: '주요 메뉴', explore: '가이드 찾기', creators: '크리에이터',
    merchants: '파트너 매장', agent: '여행 에이전트', about: 'KINNSO 소개', contact: '문의하기',
    'for-creators': '크리에이터 안내', 'for-business': '파트너 매장 안내', 'legal/creator-terms': '크리에이터 약관'},
  th: {skip: 'ข้ามไปยังเนื้อหา', home: 'หน้าแรก', navigation: 'เมนูหลัก', explore: 'ค้นหาคู่มือ', creators: 'ครีเอเตอร์',
    merchants: 'ร้านค้าพันธมิตร', agent: 'ผู้ช่วยวางแผนท่องเที่ยว', about: 'เกี่ยวกับ KINNSO', contact: 'ติดต่อเรา',
    'for-creators': 'สำหรับครีเอเตอร์', 'for-business': 'สำหรับธุรกิจ', 'legal/creator-terms': 'ข้อกำหนดสำหรับครีเอเตอร์'},
  'zh-cn': {skip: '跳至正文', home: '首页', navigation: '主导航', explore: '探索攻略', creators: '创作者',
    merchants: '合作商户', agent: '旅行助手', about: '关于 KINNSO', contact: '联系我们', 'for-creators': '创作者合作',
    'for-business': '商户合作', 'legal/creator-terms': '创作者条款'},
  'zh-tw': {skip: '跳至主要內容', home: '首頁', navigation: '主要導覽', explore: '探索攻略', creators: '創作者',
    merchants: '合作店家', agent: '旅遊助理', about: '關於 KINNSO', contact: '聯絡我們', 'for-creators': '創作者合作',
    'for-business': '店家合作', 'legal/creator-terms': '創作者條款'},
};

export function entryAlternates(locale: PublicLanguage, path: LocalizedEntryPath): Metadata['alternates'] {
  const url = (language: PublicLanguage) => CONSOLIDATED_ORIGIN + localizedEntryHref(language, path);
  return {
    canonical: url(locale),
    languages: Object.fromEntries(publicLanguages.map(language => [contentLanguage(language), url(language)])),
  };
}

export function localizedEntryMetadata(locale: PublicLanguage, path: LocalizedEntryPath): Metadata {
  const title = isDiscoveryPath(path) ? localizedDiscoveryTitle(locale, path) : localizedInformationTitle(locale, path);
  const description = isDiscoveryPath(path) ? localizedDiscoveryDescription(locale, path) : localizedInformationDescription(locale, path);
  return {title, description, robots: migrationRobots(), alternates: entryAlternates(locale, path)};
}

export function LocalizedEntryContent({locale, path, query, embedded = false}: {
  locale: PublicLanguage; path: LocalizedEntryPath; query: PublicEntryQuery; embedded?: boolean;
}) {
  if (isDiscoveryPath(path)) return <LocalizedDiscovery locale={locale} path={path} searchParams={query} embedded={embedded}/>;
  return <LocalizedInformation locale={locale} path={path} embedded={embedded}/>;
}

export function LocalizedEntryPage({locale, path, query}: {
  locale: AdditionalPublicLanguage; path: LocalizedEntryPath; query: PublicEntryQuery;
}) {
  return <PublicEntryFrame locale={locale} path={path} query={query}>
    <LocalizedEntryContent locale={locale} path={path} query={query}/>
  </PublicEntryFrame>;
}

export function PublicEntryFrame({locale, path, query, children}: {
  locale: PublicLanguage; path?: LocalizedEntryPath; query?: PublicEntryQuery; children: ReactNode;
}) {
  const labels = navigation[locale];
  const Container = path === undefined ? 'div' : 'main';
  const navLink = (route: Exclude<LocalizedEntryPath, ''>): ReactNode => (
    <Link key={route} href={localizedEntryHref(locale, route)} aria-current={route === path ? 'page' : undefined}>{labels[route]}</Link>
  );
  return <div className="k-app public-entry-site">
    <a className="k-skip" href="#k-main">{labels.skip}</a>
    <header className="public-entry-header">
      <Link className="k-logo" href={'/' + locale} aria-label={'KINNSO · ' + labels.home}><PicksWordmark/></Link>
      <nav aria-label={labels.navigation}>{navLink('explore')}{navLink('creators')}{navLink('merchants')}{navLink('agent')}</nav>
    </header>
    <Container id="k-main" className={path === undefined ? 'k-main picks-reading' : 'k-main'} tabIndex={-1}>
      {children}
    </Container>
    <footer className="k-footer public-entry-footer">
      <span>© Kinnso 2026</span>
      <div>{navLink('about')}{navLink('contact')}{navLink('for-creators')}{navLink('for-business')}{navLink('legal/creator-terms')}</div>
      {path !== undefined && <PublicEntryLanguages locale={locale} path={path} suffix={publicFilterSuffix(path, query ?? {})}/>}
    </footer>
  </div>;
}
