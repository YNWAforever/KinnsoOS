import { randomUUID } from 'node:crypto';
import {
  expect, type Browser, type BrowserContext, type Locator, type Page,
} from '@playwright/test';
import { verifyTestTarget } from '../../../scripts/verify-test-target.mjs';
import { createConnectedAccount } from './connected-pilot-fixture';
import {
  createConnectedJourney, creatorJourneyOrigin, journeyOrigins, type ConnectedJourney,
} from './connected-journey';
import { enterControl, expectNoOverflow, waitForClientReady } from './connected-journey-browser';
import { runStarterFixtureSql, sqlJson } from './starter-fixture';

export type Locale = 'en' | 'zh-HK';
export type ViewportSpec = {name: 'desktop' | 'mobile'; width: number; height: number};
export type Account = Awaited<ReturnType<typeof createConnectedAccount>>;
export type CreatorAccount = Account & {displayName: string; handle: string};
export type LocalPage = {context: BrowserContext; page: Page};

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const localeText = (locale: Locale) => (english: string, chinese: string) =>
  locale === 'en' ? english : chinese;

function checkedUuid(value: string, label = 'id') {
  if (!uuidPattern.test(value)) throw Error('Invalid synthetic ' + label);
  return value.toLowerCase();
}

function uuidSql(value: string) {
  return `(${sqlJson(checkedUuid(value))} #>> '{}')::uuid`;
}

function idsSql(ids: readonly string[]) {
  return sqlJson(ids.map(id => checkedUuid(id)));
}

function transientVerifierError(error: unknown) {
  return error instanceof Error &&
    error.message.includes('actual isolated test target identity could not be verified');
}

export async function guardLocalContext(context: BrowserContext) {
  await context.route('**/*', route => {
    const origin = new URL(route.request().url()).origin;
    return origin === creatorJourneyOrigin || origin === journeyOrigins.matching
      ? route.fallback() : route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', socket => socket.close());
}

export async function newLocalPage(
  browser: Browser, viewport: ViewportSpec, options: {signedOut?: boolean} = {},
): Promise<LocalPage> {
  const context = await browser.newContext({
    baseURL: creatorJourneyOrigin,
    viewport: {width: viewport.width, height: viewport.height},
    timezoneId: 'Asia/Singapore',
    serviceWorkers: 'block',
  });
  await guardLocalContext(context);
  if (!options.signedOut) {
    try {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: creatorJourneyOrigin});
    } catch { /* Clipboard evidence is optional on hosts without permission support. */ }
  }
  return {context, page: await context.newPage()};
}

export async function signIn(page: Page, origin: string, next: string, account: Account) {
  await page.goto(origin + '/en/sign-in?next=' + encodeURIComponent(next));
  await waitForClientReady(page);
  const form = page.locator('form.k-form');
  await expect(form).toBeVisible();
  await form.getByLabel('Email', {exact: true}).fill(account.email);
  await form.getByLabel('Password', {exact: true}).fill(account.password);
  const destination = new URL(next, origin);
  await Promise.all([
    page.waitForURL(url => url.origin === destination.origin && url.pathname === destination.pathname &&
      url.search === destination.search, {timeout: 30_000}),
    form.getByRole('button', {name: 'Sign in', exact: true}).click(),
  ]);
  await page.waitForLoadState('load');
  await waitForClientReady(page);
}

export async function copyText(page: Page, target: Locator) {
  await target.selectText();
  await page.keyboard.press('Control+C');
  return page.evaluate(async () => {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  });
}

export function completionUi(page: Page, locale: Locale) {
  const t = localeText(locale);
  const panel = page.getByRole('region', {name: t('Guide completion', '攻略完成檢查'), exact: true});
  const notes = panel.getByRole('region', {name: t('Private preparation', '私人準備工作')});
  const form = notes.getByRole('form', {name: t('Private evidence', '私人資料')});
  const button = (name: string) => page.getByRole('button', {name, exact: true});
  const field = (name: string) => form.getByLabel(name, {exact: true});
  const add = button(t('Add evidence', '新增私人資料'));
  const saveEvidence = button(t('Save evidence', '儲存私人資料'));
  const dayStop = (day: number, stop: number) => t(`Day ${day}, stop ${stop}`, `第 ${day} 日，第 ${stop} 站`);
  const revision = async (number: number) => expect(notes).toContainText(
    t(`Evidence revision ${number}`, `私人資料版本 ${number}`));
  const saved = async (number: number) => {
    await revision(number);
    await expect(notes.getByRole('status')).toHaveText(t('Private evidence saved.', '私人資料已儲存。'));
  };
  const stop = (day: number, position: number) => notes.locator('details').filter({
    has: page.locator('summary', {hasText: dayStop(day, position)}),
  });
  const fill = async (title: string, note: string, basis: 'own' | 'licensed' | 'reference' = 'own') => {
    await field(t('Evidence title', '資料標題')).fill(title);
    await field(t('Basis', '資料依據')).selectOption(basis);
    await field(t('Private note', '私人筆記')).fill(note);
  };
  return {t, panel, notes, form, button, field, add, saveEvidence, dayStop, revision, saved, stop, fill};
}

export function editorUi(page: Page, locale: Locale) {
  const t = localeText(locale);
  const root = page.getByTestId('creator-editor');
  const guideTitle = root.getByLabel(t('Guide title', '攻略名稱'), {exact: true});
  const summary = root.getByLabel(t('Summary', '摘要'), {exact: true});
  const stops = root.getByTestId('editor-stop');
  const days = root.getByTestId('editor-day');
  const stopTitle = (index: number) => stops.nth(index).getByLabel(t('Stop title', '站點名稱'), {exact: true});
  const button = (name: string) => root.getByRole('button', {name, exact: true});
  const saveDraft = button(t('Save draft', '保存草稿'));
  const publish = button(t('Publish structured version', '發布結構化版本'));
  const previewButton = button(t('Preview', '預覽'));
  const preview = page.getByRole('region', {name: t('Guide preview', '攻略預覽'), exact: true});
  const moveStopDown = (index: number) => stops.nth(index).getByRole('button', {
    name: t('Move stop down', '站點下移'), exact: true,
  });
  const confirm = (action: 'save' | 'publish' | 'unpublish' | 'discard') => page.getByRole('region', {
    name: action === 'publish' || action === 'save' ? t('Confirm complete content', '確認完整內容')
      : action === 'unpublish' ? t('Confirm unpublish', '確認下架')
        : t('Confirm discard', '確認除草稿'),
    exact: true,
  });
  return {
    t, root, guideTitle, summary, stops, days, stopTitle, button, saveDraft, publish, previewButton,
    preview, moveStopDown, confirm,
  };
}

export async function createCreatorHarness() {
  const journey: ConnectedJourney = await createConnectedJourney({includeCreator: true});
  const target = verifyTestTarget();
  const admin = journey.admin;
  const accountIds = new Set<string>();
  const studioGuideIds = new Set<string>();
  let cleaned = false;

  function guardedSql(statement: string) {
    let failure: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return runStarterFixtureSql(statement, target);
      } catch (error) {
        failure = error;
        if (!transientVerifierError(error) || attempt === 2) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
      }
    }
    throw failure;
  }

  async function createReadyCreator(label: string): Promise<CreatorAccount> {
    const slug = label.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'creator';
    const suffix = randomUUID().replaceAll('-', '').slice(0, 8);
    const account = await createConnectedAccount(admin, 'creator', `task4-${slug}-${suffix}`);
    accountIds.add(account.id);
    const displayName = `Task 4 ${label} ${suffix}`;
    const handle = `t4-${slug}-${suffix}`;
    const updated = await admin.from('creators').update({
      status: 'active',
      display_name: displayName,
      handle,
      public_profile: {bio: '', niches: ['Travel'], content_pillars: [], tone: [], languages: ['English']},
    }).eq('id', account.id).select('id,status,handle').single();
    if (updated.error || updated.data?.id !== account.id || updated.data.status !== 'active' ||
        updated.data.handle !== handle) throw Error('Ready creator fixture failed');
    return {...account, displayName, handle};
  }

  async function createTraveller(label: string): Promise<Account> {
    const slug = label.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'traveller';
    const account = await createConnectedAccount(admin, 'traveller', `task4-${slug}-${randomUUID().slice(0, 8)}`);
    accountIds.add(account.id);
    return account;
  }

  async function setCreatorStatus(account: CreatorAccount | Account, status: 'active' | 'suspended') {
    checkedUuid(account.id);
    const updated = await admin.from('creators').update({status}).eq('id', account.id)
      .select('id,status').single();
    if (updated.error || updated.data?.id !== account.id || updated.data.status !== status) {
      throw Error('Creator status fixture failed');
    }
  }

  function registerGuide(guideId: string, studio = false) {
    const id = checkedUuid(guideId, 'guide');
    if (studio) studioGuideIds.add(id);
    return id;
  }

  async function api(
    page: Page, account: Account | null, method: string, path: string, data?: unknown,
    origin = creatorJourneyOrigin,
  ) {
    const headers: Record<string, string> = {Origin: origin};
    if (account) headers['X-Kinnso-Intent-Actor'] = account.id;
    const response = await page.request.fetch(origin + path, {
      method,
      headers,
      ...(data === undefined ? {} : {data: data as never}),
      maxRedirects: 0,
    });
    const text = await response.text();
    let body: Record<string, any> | null = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* Unexpected non-JSON response. */ }
    return {status: response.status(), body};
  }

  async function apiData(page: Page, account: Account, method: string, path: string, data?: unknown) {
    const result = await api(page, account, method, path, data);
    if (result.status < 200 || result.status >= 300 || result.body?.ok !== true) {
      throw Error(`${method} ${path.split('?')[0]} returned ${result.status} ${result.body?.code ?? ''}`.trim());
    }
    return result.body.data;
  }

  function inspectGuide(guideId: string) {
    const id = checkedUuid(guideId, 'guide');
    const result = guardedSql(`select jsonb_build_object(
      'guide', (select jsonb_build_object(
        'status',g.status,'publishedAt',g.published_at,'creatorId',g.creator_id,
        'sourceRefs',g.source_refs,'rightsBasis',g.rights_basis,'placeVerifiedAt',g.place_verified_at,
        'publishedVersion',(select coalesce(max(v.version),0) from public.guide_versions v where v.guide_id=g.id)
      ) from public.guides g where g.id=${uuidSql(id)}),
      'draft', (select jsonb_build_object(
        'revision',d.revision,'baseVersion',d.base_version,'payload',d.payload
      ) from kinnso_internal.guide_drafts d where d.guide_id=${uuidSql(id)}),
      'completion', (select jsonb_build_object(
        'guideId',c.guide_id,'ownerId',c.owner_id,'revision',c.revision,
        'items',c.items,'dismissedImportStops',c.dismissed_import_stops,'updatedAt',c.updated_at
      ) from kinnso_internal.guide_completion_sheets c where c.guide_id=${uuidSql(id)}),
      'import', (select jsonb_build_object(
        'guideId',i.guide_id,'ownerId',i.owner_id,'requestId',i.request_id,'origin',i.origin,
        'proposalDigest',i.proposal_digest,'proposal',i.proposal,'associations',i.associations,
        'stopIds',i.stop_ids,'proposalMd5',md5(i.proposal::text),
        'associationsMd5',md5(i.associations::text),'stopIdsMd5',md5(i.stop_ids::text),
        'receivedAt',i.received_at
      ) from kinnso_internal.agent_guide_imports i where i.guide_id=${uuidSql(id)}),
      'attestations', (select coalesce(jsonb_agg(jsonb_build_object(
        'draftRevision',a.draft_revision,'rightsBasis',a.rights_basis,'attesterId',a.attester_id,
        'statementHash',a.statement_hash,'attestedAt',a.attested_at
      ) order by a.draft_revision),'[]'::jsonb)
      from kinnso_internal.guide_draft_attestations a where a.guide_id=${uuidSql(id)}),
      'versionAttestations', (select coalesce(jsonb_agg(jsonb_build_object(
        'version',a.version,'rightsBasis',a.rights_basis,'attesterId',a.attester_id,
        'statementHash',a.statement_hash,'attestedAt',a.attested_at
      ) order by a.version),'[]'::jsonb)
      from kinnso_internal.guide_version_attestations a where a.guide_id=${uuidSql(id)}),
      'studioBinding', (select jsonb_build_object(
        'threadId',b.thread_id,'artifactId',b.artifact_id,'artifactRevision',b.artifact_revision,
        'ownerId',b.owner_actor_id,'selectedBlockIds',b.selected_block_ids,'sourceRefs',b.source_refs
      ) from kinnso_internal.studio_guide_bindings b where b.guide_id=${uuidSql(id)}),
      'tombstone', exists(select 1 from kinnso_internal.studio_guide_tombstones t where t.guide_id=${uuidSql(id)}),
      'versions', (select coalesce(jsonb_agg(jsonb_build_object(
        'version',v.version,'content',v.content,'publishedAt',v.published_at,'withdrawnAt',v.withdrawn_at
      ) order by v.version),'[]'::jsonb) from public.guide_versions v where v.guide_id=${uuidSql(id)})
    )::text;`);
    return JSON.parse(result) as {
      guide: Record<string, any> | null;
      draft: {revision: number; baseVersion: number; payload: Record<string, any>} | null;
      completion: Record<string, any> | null;
      import: Record<string, any> | null;
      attestations: Array<Record<string, any>>;
      versionAttestations: Array<Record<string, any>>;
      studioBinding: Record<string, any> | null;
      tombstone: boolean;
      versions: Array<Record<string, any>>;
    };
  }

  function inspectCreatorRequest(actorId: string, requestId: string) {
    const result = guardedSql(`select coalesce((
      select jsonb_build_object(
        'digest',r.digest,'result',r.result,'resultMd5',md5(r.result::text),'createdAt',r.created_at
      ) from kinnso_internal.creator_requests r
      where r.actor_id=${uuidSql(actorId)} and r.request_id=${uuidSql(requestId)}
    ), 'null'::jsonb)::text;`);
    return JSON.parse(result) as Record<string, any> | null;
  }

  function inspectStudioSource(sourceId: string) {
    const result = guardedSql(`select coalesce((
      select jsonb_build_object(
        'id',s.id,'threadId',s.thread_id,'ownerId',s.owner_actor_id,'title',s.title,
        'bodyLength',char_length(s.body),'version',s.revision,'aclVersion',s.acl_version,
        'hash',s.content_hash,'rights',s.rights_state,'status',s.status
      ) from public.studio_sources s where s.id=${uuidSql(sourceId)}
    ), 'null'::jsonb)::text;`);
    return JSON.parse(result) as Record<string, any> | null;
  }

  async function cleanup() {
    if (cleaned) return;
    const accounts = [...accountIds];
    const studioIds = [...studioGuideIds];
    const ownSummary: Record<string, any> = {accounts: accounts.length, studioGuides: studioIds.length};
    let failure: unknown;
    try {
      if (accounts.length || studioIds.length) {
        const accountSql = idsSql(accounts);
        const studioSql = idsSql(studioIds);
        const result = guardedSql(`begin;
          create temp table task4_cleanup_guides on commit drop as
            select id from public.guides where ${accountSql} ? creator_id::text;
          delete from public.guides g using task4_cleanup_guides owned
            where g.id=owned.id and ${accountSql} ? g.creator_id::text;
          delete from kinnso_internal.studio_guide_tombstones tombstone
            where ${studioSql} ? tombstone.guide_id::text
              or exists(select 1 from task4_cleanup_guides owned where owned.id=tombstone.guide_id);
          delete from public.trips trip where ${accountSql} ? trip.owner_user_id::text;
          delete from auth.users account where ${accountSql} ? account.id::text;
          select jsonb_build_object(
            'accounts',(select count(*) from auth.users where ${accountSql} ? id::text),
            'creators',(select count(*) from public.creators where ${accountSql} ? id::text),
            'guides',(select count(*) from public.guides where ${accountSql} ? creator_id::text),
            'guideIds',(select count(*) from public.guides g join task4_cleanup_guides owned on owned.id=g.id),
            'drafts',(select count(*) from kinnso_internal.guide_drafts d
              join task4_cleanup_guides owned on owned.id=d.guide_id),
            'completions',(select count(*) from kinnso_internal.guide_completion_sheets c
              join task4_cleanup_guides owned on owned.id=c.guide_id),
            'imports',(select count(*) from kinnso_internal.agent_guide_imports i
              join task4_cleanup_guides owned on owned.id=i.guide_id),
            'requests',(select count(*) from kinnso_internal.creator_requests where ${accountSql} ? actor_id::text),
            'trips',(select count(*) from public.trips where ${accountSql} ? owner_user_id::text),
            'studioThreads',(select count(*) from public.studio_threads where ${accountSql} ? owner_actor_id::text),
            'studioSources',(select count(*) from public.studio_sources where ${accountSql} ? owner_actor_id::text),
            'studioBindings',(select count(*) from kinnso_internal.studio_guide_bindings where ${accountSql} ? owner_actor_id::text),
            'studioHandoffs',(select count(*) from kinnso_internal.studio_handoffs where ${accountSql} ? actor_id::text),
            'studioTombstones',(select count(*) from kinnso_internal.studio_guide_tombstones tombstone
              where ${studioSql} ? tombstone.guide_id::text
                or exists(select 1 from task4_cleanup_guides owned where owned.id=tombstone.guide_id))
          )::text;
          commit;`);
        ownSummary.checks = JSON.parse(result);
        if (Object.values(ownSummary.checks).some(value => Number(value) !== 0)) {
          throw Error('Task 4 fixture cleanup left owned rows: ' + JSON.stringify(ownSummary.checks));
        }
      }
    } catch (error) {
      failure = error;
    }
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await journey.cleanup();
          ownSummary.baseCleaned = true;
          break;
        } catch (error) {
          if (!transientVerifierError(error) || attempt === 2) throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
        }
      }
    } catch (error) {
      failure = failure ? new AggregateError([failure, error], 'Task 4 fixture and base cleanup failed') : error;
    }
    if (failure) throw failure;
    cleaned = true;
    console.log('[task4-cleanup]', JSON.stringify(ownSummary));
    return ownSummary;
  }

  return {
    journey, admin, target,
    createReadyCreator, createTraveller, setCreatorStatus, registerGuide,
    api, apiData, inspectGuide, inspectCreatorRequest, inspectStudioSource, cleanup,
  };
}

export type CreatorHarness = Awaited<ReturnType<typeof createCreatorHarness>>;

export {
  creatorJourneyOrigin, journeyOrigins, enterControl, expectNoOverflow, waitForClientReady,
};
