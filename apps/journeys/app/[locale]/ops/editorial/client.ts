import type {Brief, Detail, Key, Photo} from '../../../../lib/newsroom/contracts';
import type {PublicLanguage} from '../../../../lib/seo/public-language';
import {keyQuery, type T, type writePayload} from './model';

export type Scope = 'workspace' | 'library';
export type Task = 'headline' | 'description' | 'rewrite' | 'translate';
export class DeskError extends Error {}
export function message(error: unknown, t: T) {
  switch (error instanceof DeskError && error.message) {
    case 'NOT_FOUND': return t('Edition not found. Check the article and language.', '找不到版本，請確認文章及語言。');
    case 'INVALID': return t('Check the fields and article ID. The request was rejected.', '未能提交，請檢查各欄及文章識別碼。');
    case 'CONFLICT': return t('Another version exists. Copy your changes before loading the latest version.', '已有其他版本。請先複製修改，再載入最新版本。');
    default: return t('Could not confirm the request. Check the latest version before retrying.', '未能確認結果。重試前請先核對最新版本。');
  }
}
export type Desk = ReturnType<typeof createDesk>;
export type Listing = {items: Brief[]; total: number};

export function createDesk(actorId: string, deny: () => void) {
  const lifetime = new AbortController();
  async function request<T>(path: string, payload?: object, signal?: AbortSignal, method = payload ? 'POST' : 'GET'): Promise<T> {
    const multipart = payload instanceof FormData;
    const response = await fetch('/api/ops/editorial' + path, {
      method,
      body: multipart ? payload : payload ? JSON.stringify(payload) : undefined,
      headers: {'X-Kinnso-Intent-Actor': actorId, ...(payload && !multipart ? {'Content-Type': 'application/json'} : {})},
      cache: 'no-store', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
      signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(payload ? 90000 : 20000), ...(signal ? [signal] : [])]),
    });
    const result = await response.json().catch(() => null);
    lifetime.signal.throwIfAborted();
    signal?.throwIfAborted();
    if (response.status === 401 || response.status === 403 || result?.code === 'AUTH_REQUIRED' || result?.code === 'FORBIDDEN') {
      deny();
      throw new DeskError('FORBIDDEN');
    }
    if (!response.ok || result?.ok !== true || result.data == null) {
      throw new DeskError(result?.code === 'NOT_FOUND' && response.status !== 404 ? 'UNAVAILABLE' : result?.code ?? 'UNAVAILABLE');
    }
    return result.data;
  }

  function checked(data: Detail, key: Key) {
    if (!data.edition?.draft || keyQuery(data.edition) !== keyQuery(key) ||
        !Number.isInteger(data.edition.revision) || !Array.isArray(data.history) || !Array.isArray(data.languages)) {
      throw new DeskError('UNAVAILABLE');
    }
    return data;
  }
  return {
    close: () => lifetime.abort(),
    active: () => !lifetime.signal.aborted,
    list(locale: PublicLanguage, scope: Scope, q: string, offset: number, signal?: AbortSignal) {
      // Keep private title fragments out of URLs.
      if (q) return request<Listing>('', {action:'list', locale, scope, q, offset:String(offset)}, signal);
      const query = new URLSearchParams({action: 'list', locale, scope, q, offset: String(offset)});
      return request<Listing>('?' + query, undefined, signal);
    },
    async get(key: Key) {
      return checked(await request<Detail>('?action=get&' + keyQuery(key)), key);
    },
    async write(payload: ReturnType<typeof writePayload>) {
      const data = checked(await request<Detail>('', payload), payload);
      if (data.edition.revision <= payload.revision) throw new DeskError('UNAVAILABLE');
      return data;
    },
    photos: (signal: AbortSignal) => request<Photo[]>('/photos', undefined, signal),
    upload: (form: FormData) => request<Photo>('/photos', form),
    rights: (id: string, rights: Pick<Photo, 'credit' | 'source' | 'license'>) =>
      request<Photo>('/photos?id=' + encodeURIComponent(id), {...rights, confirmed: true}, undefined, 'PATCH'),
    retire: (id: string) => request<Photo>('/photos?id=' + encodeURIComponent(id), undefined, undefined, 'DELETE'),
    assist: (task: Task, locale: PublicLanguage, text: string) =>
      request<{suggestion: string}>('/assist', {task, locale, text, consent: true}),
  };
}
