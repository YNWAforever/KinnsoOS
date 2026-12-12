import Link from 'next/link';
import {contentLanguage, publicLanguages, type PublicLanguage} from '../../lib/seo/public-language';
import {localizedEntryHref, type LocalizedEntryPath} from '../../lib/routing/localized-entries';

const languageNames: Record<PublicLanguage, string> = {
  en: 'English', 'zh-HK': '繁體中文（香港）', 'zh-tw': '繁體中文（台灣）', 'zh-cn': '简体中文',
  ja: '日本語', ko: '한국어', th: 'ไทย',
};
const languageLabels: Record<PublicLanguage, string> = {
  en: 'Languages', 'zh-HK': '語言', 'zh-tw': '語言', 'zh-cn': '语言', ja: '言語', ko: '언어', th: 'ภาษา',
};

export function PublicEntryLanguages({locale, path, suffix = ''}: {
  locale: PublicLanguage; path: LocalizedEntryPath; suffix?: string;
}) {
  return <details className="public-entry-languages">
    <summary>{languageLabels[locale]} · {languageNames[locale]}</summary>
    <nav aria-label={languageLabels[locale]}>
      {publicLanguages.map(language => <Link key={language} prefetch={false}
        href={localizedEntryHref(language, path) + suffix} hrefLang={contentLanguage(language)}
        lang={contentLanguage(language)} aria-current={language === locale ? 'page' : undefined}
      >{languageNames[language]}</Link>)}
    </nav>
  </details>;
}
