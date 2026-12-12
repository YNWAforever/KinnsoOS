import {test, expect, type Page} from '@playwright/test';
import {build} from 'esbuild';
import {resolve} from 'node:path';

const origin = 'http://sme-owner.localhost';
const actor = '11111111-1111-4111-8111-111111111111';
const first = '22222222-2222-4222-8222-222222222222';
const second = '33333333-3333-4333-8333-333333333333';
const branch = '44444444-4444-4444-8444-444444444444';
const id = '55555555-5555-4555-8555-555555555555';
const fixtureCode = 'ks1_' + 'A'.repeat(43);
const now = '2026-12-13T16:01:00Z';
const expiresAt = '2026-12-13T16:16:00Z';
let bundle: string;
let css: string;

test.beforeAll(async () => {
  const result = await build({
    stdin: {resolveDir: resolve('.'), loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {SmeOwnerHandoff} from './app/[locale]/merchant/smeassistant/SmeOwnerHandoff';
      import {invalidateAccountViews} from './lib/trips/local-drafts';
      const root = createRoot(document.getElementById('fixture'));
      window.mountOwner = (props) => root.render(<SmeOwnerHandoff key={props.actorId + props.merchantId} {...props}/>);
      window.changeActor = (id) => invalidateAccountViews(id);
    `},
    bundle: true, write: false, outdir: 'fixture', platform: 'browser', format: 'iife', jsx: 'automatic',
    define: {'process.env.NODE_ENV': '"production"'},
    plugins: [{name:'fixture-link', setup(builder) {
      builder.onResolve({filter:/^next\/link$/}, () => ({path:'link', namespace:'fixture'}));
      builder.onLoad({filter:/.*/, namespace:'fixture'}, () => ({contents:"export default 'a';"}));
    }}],
  });
  bundle = result.outputFiles.find(file => file.path.endsWith('.js') || file.path === '<stdout>')!.text;
  css = result.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';
});

const receipt = {
  id, branchId: branch, branchName: 'Central', receivedAt: '2026-12-13T15:45:00Z', reviewedAt: null,
  snapshot: {
    businessName: 'Source café', market: 'hk', locationName: 'Source Central',
    address: '1 Source Street', district: 'Central', industry: 'Food & drink',
    offer: {
      title: 'Afternoon set', details: 'Tea and cake\nSecond line', terms: 'Dine-in only',
      priceAmount: '120.50', currency: 'HKD', validFrom: '2026-12-01', validUntil: '2026-12-13', revision: 2,
    },
  },
};

async function mount(page: Page, locale: 'en'|'zh-HK' = 'en') {
  let getStatus = 200;
  let serverTime = now;
  let issueStatus = 200;
  let codeState: null | 'issued' | 'revoked' = null;
  let receiptState: null | 'reviewed' | 'discarded' = null;
  let returnedActor = actor;
  let issueWait: Promise<void> | undefined;
  const writes: Array<Record<string, unknown>> = [];
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname !== '/api/merchant/smeassistant') {
      return route.fulfill({contentType: 'text/html', body: '<div id="fixture"></div>'});
    }
    expect(request.headers()['x-kinnso-intent-actor']).toBe(actor);
    const reply = (json: unknown, status = 200) => route.fulfill({json, status, headers: {Date: new Date(serverTime).toUTCString()}});
    if (request.method() === 'GET') {
      const merchantId = url.searchParams.get('merchantId');
      if (getStatus !== 200) return reply({ok:false}, getStatus);
      return reply({ok: true, data: {
        actorId: returnedActor, merchantId, enabled: true,
        companyName: merchantId === first ? 'Verified recipient' : 'Other company', branches: [{id: branch, name: 'Central'}],
        codes: codeState ? [{id, branchId: branch, branchName: 'Central', createdAt: now, expiresAt, usedAt: null,
          revokedAt: codeState === 'revoked' ? now : null}] : [],
        receipts: merchantId === first && receiptState !== 'discarded' ? [{...receipt, reviewedAt: receiptState === 'reviewed' ? now : null}] : [],
      }});
    }
    expect(request.headers()['content-type']).toBe('application/json');
    expect(request.headers().origin).toBe(origin);
    const body = request.postDataJSON();
    writes.push(body);
    if (body.action === 'issue') {
      await issueWait;
      if (issueStatus !== 200) return reply({ok:false}, issueStatus);
      codeState = 'issued';
      return reply({ok:true, data:{id, code: fixtureCode, expiresAt}});
    }
    if (body.action === 'revoke') codeState = 'revoked';
    if (body.action === 'review') receiptState = 'reviewed';
    if (body.action === 'discard') receiptState = 'discarded';
    return reply({ok:true, data:{id}});
  });
  await page.goto(origin);
  await page.setViewportSize({width: 320, height: 850});
  let clipboardFails = false;
  const copy: string[] = [];
  await page.exposeFunction('recordSmeCopy', (value: string) => {
    if (clipboardFails) throw Error('Clipboard denied');
    copy.push(value);
  });
  async function install() {
    await page.addStyleTag({content: css + '\nhtml {font-size:200%}'});
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {value: {writeText: (window as any).recordSmeCopy}});
    });
    const errors: string[] = [];
    const capture = (error: Error) => errors.push(error.message);
    page.on('pageerror', capture);
    await page.addScriptTag({content: bundle});
    const ready = await page.evaluate(() => typeof (window as any).mountOwner === 'function');
    page.off('pageerror', capture);
    expect(ready, errors.join('\n')).toBe(true);
  }
  const render = (merchantId = first) => page.evaluate(props => (window as any).mountOwner(props), {
    actorId: actor, locale, merchantId, companies: [{id:first, name:'First company'}, {id:second, name:'Second company'}],
  });
  await install();
  await render();
  return {
    reload: async () => {await page.reload(); await install(); await render();},
    failClipboard: () => {clipboardFails = true;},
    setServerTime: (value: string) => {serverTime = value;},
    render, writes, getCopy: () => copy,
    setGetStatus: (status: number) => {getStatus = status;},
    setIssueStatus: (status: number) => {issueStatus = status;},
    mismatchActor: () => {returnedActor = second;},
    holdIssue: () => {
      let release!: () => void;
      issueWait = new Promise<void>(done => {release = done;});
      return release;
    },
  };
}

const ui = (page: Page, part: string) => page.getByTestId('sme-owner-' + part);

async function issue(page: Page, useBranch = false) {
  await expect(ui(page, 'issue')).toBeDisabled();
  if (useBranch) await ui(page, 'branch').selectOption(branch);
  await ui(page, 'consent').check();
  await ui(page, 'issue').click();
}

test('issues after scoped consent, copies by keyboard, clears on background and revokes from metadata', async ({page}) => {
  const h = await mount(page);
  await expect(ui(page, 'recipient')).toContainText('Verified recipient');
  await page.clock.setFixedTime(new Date('2099-01-01T00:00:00Z'));
  await issue(page, true);
  await expect(ui(page, 'credential')).toContainText(fixtureCode);
  await ui(page, 'copy').focus();
  await page.keyboard.press('Enter');
  await expect.poll(h.getCopy).toEqual([fixtureCode]);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {configurable:true, value:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(ui(page, 'credential')).toHaveCount(0);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {configurable:true, value:false});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(ui(page, 'revoke')).toBeVisible();
  await expect(ui(page, 'credential')).toHaveCount(0);
  await ui(page, 'revoke').click();
  await expect(ui(page, 'revoke')).toHaveCount(0);
  expect(h.writes).toEqual([{action:'issue', merchantId:first, branchId:branch}, {action:'revoke', merchantId:first, id}]);
  expect(await page.evaluate(() => [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].join(' '))).not.toContain(fixtureCode);
  await h.reload();
  await expect(ui(page, 'recipient')).toContainText('Verified recipient');
  await expect(ui(page, 'credential')).toHaveCount(0);
});

test('expiry hides the raw code against elapsed server time with a skewed device clock', async ({page}) => {
  await page.clock.install({time:new Date('2099-01-01T00:00:00Z')});
  const h = await mount(page);
  await expect(ui(page, 'recipient')).toBeVisible();
  await issue(page);
  await expect(ui(page, 'credential')).toContainText(fixtureCode);
  h.setServerTime('2026-12-13T16:17:00Z');
  await page.clock.fastForward(16 * 60_000);
  await expect(ui(page, 'credential')).toHaveCount(0);
  await expect(page.getByText('Expired · Central')).toBeVisible();
  await expect(page.getByText('Code ready to copy.')).toHaveCount(0);
});

test('clipboard failure permits manual copy and a reload keeps only active metadata', async ({page}) => {
  const h = await mount(page);
  await expect(ui(page, 'recipient')).toBeVisible();
  await issue(page);
  await expect(ui(page, 'credential')).toContainText(fixtureCode);
  h.failClipboard();
  await ui(page, 'copy').click();
  await expect(page.getByText('Copy did not work.', {exact:false})).toBeVisible();
  await expect(ui(page, 'credential').locator('code')).toBeFocused();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(fixtureCode);
  await h.reload();
  await expect(ui(page, 'revoke')).toBeVisible();
  await expect(ui(page, 'credential')).toHaveCount(0);
});

test('receipt preserves source text, labels market-day expiry and requires discard confirmation in zh-HK', async ({page}) => {
  const h = await mount(page, 'zh-HK');
  await expect(page.getByRole('heading', {name:'私人交接紀錄'})).toBeVisible();
  const source = ui(page, 'snapshot');
  await source.locator('summary').focus();
  await page.keyboard.press('Enter');
  for (const value of ['Source café', 'Source Central', '1 Source Street', 'Food & drink', '香港', 'HKD 120.50',
    'Tea and cake', 'Second line', 'Dine-in only', '2026-12-01', '2026-12-13', '有效期已過']) {
    await expect(source).toContainText(value);
  }
  await ui(page, 'review').click();
  await expect(ui(page, 'review')).toHaveCount(0);
  await ui(page, 'discard').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(h.writes).toEqual([{action:'review', merchantId:first, id}]);
  await ui(page, 'discard').click();
  await ui(page, 'confirm-discard').click();
  await expect(ui(page, 'empty')).toBeVisible();
  expect(h.writes.at(-1)).toEqual({action:'discard', merchantId:first, id});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('read and write failures do not become empty success, and actor denial masks the workspace', async ({page}) => {
  const h = await mount(page);
  await expect(ui(page, 'snapshot')).toBeVisible();
  h.setGetStatus(503);
  await ui(page, 'refresh').click();
  await expect(ui(page, 'read-error')).toBeVisible();
  await expect(ui(page, 'empty')).toHaveCount(0);
  h.setGetStatus(200);
  await ui(page, 'refresh').click();
  h.setIssueStatus(503);
  await issue(page);
  await expect(ui(page, 'write-error')).toBeVisible();
  await expect(ui(page, 'credential')).toHaveCount(0);
  h.mismatchActor();
  await ui(page, 'refresh').click();
  await expect(ui(page, 'denied')).toBeVisible();
  await expect(page.getByText('Verified recipient', {exact:true})).toHaveCount(0);
  await expect(ui(page, 'snapshot')).toHaveCount(0);
});

test('late issuance cannot restore a credential after a company switch or actor invalidation', async ({page}) => {
  const h = await mount(page);
  await expect(ui(page, 'recipient')).toBeVisible();
  const release = h.holdIssue();
  await issue(page);
  await expect.poll(() => h.writes.length).toBe(1);
  await ui(page, 'company').selectOption(second);
  await expect(ui(page, 'recipient')).toContainText('Other company');
  release();
  await expect(ui(page, 'credential')).toHaveCount(0);
  await page.evaluate(id => (window as any).changeActor(id), second);
  await expect(ui(page, 'denied')).toBeVisible();
  await expect(page.getByText('Other company', {exact:true})).toHaveCount(0);
});
