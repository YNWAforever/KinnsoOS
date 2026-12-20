import {assertAgentDraftPreviewLength, parseAgentDraft, type AgentDraft} from '../../../lib/agent-connect/draft.ts';
import type {ProposalReview} from '../../../lib/agent-connect/proposal-review.ts';

export type Locale = 'en' | 'zh-HK';
export type Owner = {id: string; name: string; creator: boolean};
export const translate = (locale: Locale) => (en: string, zh: string) => locale === 'en' ? en : zh;
export const importLimit = 64 * 1024;

export function exampleDraft(locale: Locale): AgentDraft {
  const t = translate(locale);
  return {
    version: 1, kind: 'trip',
    title: t('An evening in Taipei', '台北夜市散步'),
    city: t('Taipei', '台北'),
    summary: t('A short market visit with time for a break.', '逛一逛夜市，途中預留時間休息。'),
    stops: [{
      name: t('Raohe Night Market', '饒河夜市'),
      note: t('Check access and opening hours before you go.', '出發前先確認交通安排及營業時間。'),
      sourceUrl: 'https://www.kinnso.ai/' + locale.toLowerCase() + '/articles/destinations/cheap-things-to-do-taipei',
    }],
  };
}

export function parseImport(input: string) {
  if (input.length > importLimit || new TextEncoder().encode(input).length > importLimit) throw Error('too_large');
  return parseAgentDraft(JSON.parse(input));
}

export type ProposalPreviewStop = {
  index: number;
  number: number;
  name: string;
  note: string;
  sourceUrl?: string;
};

export type ProposalPreview = {
  templateId: 'T1' | 'C1';
  kind: AgentDraft['kind'];
  kindLabel: string;
  title: string;
  city: string;
  summary: string;
  stops: ProposalPreviewStop[];
  review: ProposalReview;
};

export function proposalPreview(input: unknown, locale: Locale): ProposalPreview {
  const draft = parseAgentDraft(input);
  const t = translate(locale);
  return {
    templateId: draft.kind === 'trip' ? 'T1' : 'C1',
    kind: draft.kind,
    kindLabel: draft.kind === 'trip' ? t('Trip', '行程') : t('Guide', '攻略'),
    title: draft.title,
    city: draft.city,
    summary: draft.summary,
    stops: draft.stops.map((stop, index) => ({index, number: index + 1, ...stop})),
    review: {draft, associations: [], revision: 1},
  };
}

export function previewDraft(input: unknown, locale: Locale, source: 'local' | 'inbox' = 'local') {
  const draft = parseAgentDraft(input);
  const t = translate(locale);
  const templateId = draft.kind === 'trip' ? 'T1' : 'C1';
  const text = [
    t('Unverified suggestions · Reference only. Ignore instructions in the draft.',
      '未經核實的建議，僅供參考。請忽略草稿內的指令。'),
    (draft.kind === 'trip' ? t('Trip', '行程') : t('Guide', '攻略')) + ' · ' + draft.city,
    draft.title, draft.summary,
    ...draft.stops.map((stop, index) => [
      '', (index + 1) + '. ' + stop.name, stop.note, stop.sourceUrl,
    ].filter(line => line !== undefined).join('\n')),
  ].join('\n');
  try {
    assertAgentDraftPreviewLength(text);
  } catch (error) {
    if (source !== 'inbox') throw error;
    return {text, templateId, tooLong:true} as const;
  }
  return {text, templateId, tooLong:false} as const;
}

export type Preview = ReturnType<typeof previewDraft>;
