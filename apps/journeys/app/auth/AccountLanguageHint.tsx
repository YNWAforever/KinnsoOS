import Link from 'next/link';
import {additionalPublicLanguage} from '../../lib/routing/localized-entries';
import {contentLanguage} from '../../lib/seo/public-language';

const labels = {
  ja: ['アカウント画面は英語で表示されます。','アカウント画面は繁体字中国語で表示されます。','日本語でガイドを探す'],
  ko: ['계정 화면은 영어로 표시됩니다.','계정 화면은 중국어 번체로 표시됩니다.','한국어로 가이드 찾기'],
  th: ['หน้าบัญชีจะแสดงเป็นภาษาอังกฤษ','หน้าบัญชีจะแสดงเป็นภาษาจีนตัวเต็ม','สำรวจคู่มือภาษาไทย'],
  'zh-cn': ['账户页面使用英语。','账户页面使用繁体中文。','用简体中文探索攻略'],
  'zh-tw': ['帳戶頁面使用英文。','帳戶頁面使用香港繁體中文。','瀏覽台灣繁體中文攻略'],
};

export function AccountLanguageHint({locale,fromLocale,next}: {
  locale:string; fromLocale?:string|string[]|null; next?:string;
}) {
  const task = next ? new URL(next,'https://return.invalid') : null;
  const language = additionalPublicLanguage(typeof fromLocale === 'string' ? fromLocale : '')
    ?? additionalPublicLanguage(task?.pathname.split('/')[1] ?? '')
    ?? additionalPublicLanguage(task?.searchParams.get('fromLocale') ?? '');
  if (!language) return null;
  const [english,chinese,explore] = labels[language];
  return <p lang={contentLanguage(language)}>
    {locale === 'zh-HK' ? chinese : english}{' '}
    <Link href={'/' + language + '/explore'} hrefLang={contentLanguage(language)}>{explore}</Link>
  </p>;
}
