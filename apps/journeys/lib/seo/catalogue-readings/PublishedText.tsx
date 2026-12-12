'use client';

import {createContext, useContext, useState, type ReactNode} from 'react';
import {contentLanguage, type PublicLanguage} from '../public-language';
import {readingOf, type PublishedReadings} from './shared';

type ReadingState = {locale: PublicLanguage; readings: PublishedReadings; translatedContent: boolean; original: boolean; toggle: () => void};
const ReadingContext = createContext<ReadingState | null>(null);
const labels: Record<PublicLanguage, [string, string]> = {
  en: ['Reading translation', 'Show original text'],
  'zh-HK': ['閱讀譯文', '顯示原文'], 'zh-tw': ['閱讀譯文', '顯示原文'], 'zh-cn': ['阅读译文', '显示原文'],
  ja: ['翻訳を表示', '原文を表示'], ko: ['번역문 보기', '원문 보기'], th: ['ดูคำแปล', 'ดูข้อความต้นฉบับ'],
};

export function PublishedReadingProvider({locale, readings, translatedContent = true, children}: {
  locale: PublicLanguage; readings: PublishedReadings; translatedContent?: boolean; children: ReactNode;
}) {
  const [original, setOriginal] = useState(false);
  return <ReadingContext.Provider value={{locale, readings, translatedContent, original, toggle: () => setOriginal(value => !value)}}>
    {children}
  </ReadingContext.Provider>;
}

export function PublishedText({children}: {children: string}) {
  const state = useContext(ReadingContext);
  if (!state || state.original) return children;
  const reading = readingOf(children, state.readings);
  return reading === children ? children : <span lang={contentLanguage(state.locale)}>{reading}</span>;
}

export function PublishedReadingSwitch() {
  const state = useContext(ReadingContext);
  if (!state || !Object.keys(state.readings).length) return null;
  const [translation, original] = labels[state.locale];
  return <button type="button" className="published-reading-switch" lang={contentLanguage(state.locale)}
    onClick={state.toggle} aria-pressed={state.original}>{state.original ? translation : original}</button>;
}

export function usePublishedReadingState() {
  const state = useContext(ReadingContext);
  return {translated: !!state && !state.original && state.translatedContent && Object.keys(state.readings).length > 0};
}
