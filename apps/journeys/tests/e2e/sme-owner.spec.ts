import {test, expect, type Page} from '@playwright/test';
import {build} from 'esbuild';
import {resolve} from 'node:path';

const origin = 'http://sme-owner.localhost';
const actor = '11111111-1111-4111-8111-111111111111';
const first = '22222222-2222-4222-8222-222222222222';
const second = '33333333-3333-4333-8333-333333333333';
const branch = '44444444-4444-4444-8444-444444444444';
const anotherBranch = '46464646-4646-4646-8646-464646464646';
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

type CodeDestination = {branchId: string | null; branchName: string | null};

async function mount(page: Page, locale: 'en'|'zh-HK' = 'en') {
  const path = '/' + locale + '/merchant/smeassistant';
  let getStatus = 200;
  let serverTime = now;
  let readDate: string | null | undefined;
  let writeStatus: number | 'offline' | 'malformed' = 200;
  let companyName = 'Verified recipient';
  let branchName = 'Central';
  let issued: (CodeDestination & {merchantId: string; revokedAt: string | null}) | null = null;
  let issueDestination: CodeDestination | undefined;
  let readGate: {entered: () => void; wait: Promise<void>} | undefined;
  let receiptState: null | 'reviewed' | 'discarded' = null;
  let receivedAt = receipt.receivedAt;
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
    const reply = (json: unknown, status = 200) => {
      const date = request.method() === 'GET' && readDate !== undefined ? readDate : serverTime;
      return route.fulfill({json, status, headers: date !== null ? {Date: new Date(date).toUTCString()} : {}});
    };
    if (request.method() === 'GET') {
      const merchantId = url.searchParams.get('merchantId');
      const gate = readGate;
      readGate = undefined;
      gate?.entered();
      await gate?.wait;
      if (getStatus !== 200) return reply({ok:false}, getStatus);
      return reply({ok: true, data: {
        actorId: returnedActor, merchantId, enabled: true,
        companyName: merchantId === first ? companyName : 'Other company', branches: [{id: branch, name: branchName}],
        codes: issued && issued.merchantId === merchantId ? [{id, branchId: issued.branchId, branchName: issued.branchName,
          createdAt: now, expiresAt, usedAt: null, revokedAt: issued.revokedAt}] : [],
        receipts: merchantId === first && receiptState !== 'discarded'
          ? [{...receipt, receivedAt, reviewedAt: receiptState === 'reviewed' ? now : null}] : [],
      }});
    }
    expect(request.headers()['content-type']).toBe('application/json');
    expect(request.headers().origin).toBe(origin);
    const body = request.postDataJSON();
    writes.push(body);
    if (body.action === 'issue') await issueWait;
    if (writeStatus === 'offline') return route.abort('failed');
    if (writeStatus === 'malformed') return reply({ok:true, data:{id}});
    if (writeStatus !== 200) return reply({ok:false}, writeStatus);
    if (body.action === 'issue') {
      const destination = issueDestination ?? {branchId: body.branchId, branchName: body.branchId ? branchName : null};
      issued = {...destination, merchantId: body.merchantId, revokedAt: null};
      return reply({ok:true, data:{id, code: fixtureCode, expiresAt}});
    }
    if (body.action === 'revoke' && issued) issued.revokedAt = now;
    if (body.action === 'review') receiptState = 'reviewed';
    if (body.action === 'discard') receiptState = 'discarded';
    return reply({ok:true, data:{id}});
  });
  await page.goto(origin + path);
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
  const render = (merchantId = new URL(page.url()).searchParams.get('company') ?? first) => page.evaluate(props => (window as any).mountOwner(props), {
    actorId: actor, locale, merchantId, companies: [{id:first, name:'First company'}, {id:second, name:'Second company'}],
  });
  await install();
  await render();
  return {
    reload: async () => {await page.reload(); await install(); await render();},
    failClipboard: () => {clipboardFails = true;},
    setServerTime: (value: string) => {serverTime = value;},
    setReadDate: (value: string | null) => {readDate = value;},
    render, writes, getCopy: () => copy,
    setGetStatus: (status: number) => {getStatus = status;},
    setWriteStatus: (status: typeof writeStatus) => {writeStatus = status;},
    setCompanyName: (name: string) => {companyName = name;},
    setBranchName: (name: string) => {branchName = name;},
    setIssueDestination: (destination: CodeDestination) => {issueDestination = destination;},
    setReceivedAt: (value: string) => {receivedAt = value;},
    removeReceipt: () => {receiptState = 'discarded';},
    holdRead: () => {
      let entered!: () => void;
      let release!: () => void;
      const started = new Promise<void>(done => {entered = done;});
      readGate = {entered, wait: new Promise<void>(done => {release = done;})};
      return {started, release};
    },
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
  await expect(page.getByText('Expired · Company only')).toBeVisible();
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
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Source Central');
  await expect(dialog).toContainText('接收分店 · Central');
  await expect(dialog.locator('time')).toHaveAttribute('datetime', receipt.receivedAt);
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
  h.setWriteStatus(503);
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

for (const getStatus of [200, 403] as const) {
  test(`a forbidden discard clears private records while owner access is rechecked (${getStatus})`, async ({page}) => {
    const h = await mount(page);
    await ui(page, 'discard').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    h.setWriteStatus(403);
    h.setGetStatus(getStatus);
    const read = h.holdRead();
    await ui(page, 'confirm-discard').click();
    await read.started;
    try {
      await expect(ui(page, 'snapshot')).toHaveCount(0);
      await expect(page.getByText('Source Central', {exact:true})).toHaveCount(0);
      await expect(page.getByRole('dialog', {includeHidden:true})).toHaveCount(0);
    } finally {
      read.release();
    }
    expect(h.writes).toEqual([{action:'discard', merchantId:first, id}]);
    if (getStatus === 200) {
      await expect(ui(page, 'snapshot')).toBeVisible();
      await expect(ui(page, 'write-error')).toBeVisible();
    } else {
      await expect(ui(page, 'denied')).toBeVisible();
      await expect(ui(page, 'snapshot')).toHaveCount(0);
    }
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

const destinationChanges = [
  {name:'the refreshed company name changed', useBranch:false, afterIssue:true, change:(h: Awaited<ReturnType<typeof mount>>) => {
    h.setCompanyName('Renamed recipient');
  }},
  {name:'the refreshed branch name changed', useBranch:true, afterIssue:true, change:(h: Awaited<ReturnType<typeof mount>>) => {
    h.setBranchName('Renamed branch');
  }},
  {name:'a company-only code returned a branch', useBranch:false, afterIssue:false, change:(h: Awaited<ReturnType<typeof mount>>) => {
    h.setIssueDestination({branchId:branch, branchName:'Central'});
  }},
  {name:'the code returned another branch ID with the same name', useBranch:true, afterIssue:false, change:(h: Awaited<ReturnType<typeof mount>>) => {
    h.setIssueDestination({branchId:anotherBranch, branchName:'Central'});
  }},
  {name:'the code returned the selected branch ID with a different name', useBranch:true, afterIssue:false, change:(h: Awaited<ReturnType<typeof mount>>) => {
    h.setIssueDestination({branchId:branch, branchName:'Wrong branch name'});
  }},
];
for (const {name, useBranch, afterIssue, change} of destinationChanges) {
  test(`the raw code stays hidden when ${name}`, async ({page}) => {
    const h = await mount(page);
    await expect(ui(page, 'recipient')).toBeVisible();
    const read = h.holdRead();
    if (!afterIssue) change(h);
    await issue(page, useBranch);
    await read.started;
    if (afterIssue) change(h);
    read.release();
    await expect(ui(page, 'revoke')).toBeVisible();
    await expect(page.getByText('The code is no longer available to copy.', {exact:false})).toBeVisible();
    await expect(ui(page, 'credential')).toHaveCount(0);
    expect(h.writes).toEqual([{action:'issue', merchantId:first, branchId:useBranch ? branch : null}]);
  });
}

for (const change of ['company', 'branch'] as const) {
  test(`a background inbox refresh clears an already displayed code after ${change} drift`, async ({page}) => {
    await page.clock.install();
    const h = await mount(page);
    await expect(ui(page, 'recipient')).toBeVisible();
    await issue(page, true);
    await expect(ui(page, 'credential')).toContainText(fixtureCode);
    const read = h.holdRead();
    await page.clock.fastForward(30_000);
    await read.started;
    if (change === 'company') h.setCompanyName('Renamed recipient');
    else h.setBranchName('Renamed branch');
    read.release();
    await expect(ui(page, 'refresh')).toBeEnabled();
    await expect(ui(page, 'credential')).toHaveCount(0);
    await expect(ui(page, 'revoke')).toBeVisible();
  });
}

test('discard confirmation is disabled during refresh and submits the currently visible receipt once', async ({page}) => {
  await page.clock.install();
  const h = await mount(page);
  await ui(page, 'discard').click();
  const dialog = page.getByRole('dialog');
  const confirm = ui(page, 'confirm-discard');
  const read = h.holdRead();
  await page.clock.fastForward(30_000);
  await read.started;
  try {
    await expect(dialog).toBeVisible();
    await expect(confirm).toBeDisabled();
    await confirm.evaluate(button => (button as HTMLButtonElement).click());
    await expect(dialog).toBeVisible();
    expect(h.writes).toHaveLength(0);
    h.setReceivedAt(now);
  } finally {
    read.release();
  }
  await expect(dialog.locator('time')).toHaveAttribute('datetime', now);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(ui(page, 'empty')).toBeVisible();
  expect(h.writes).toEqual([{action:'discard', merchantId:first, id}]);
});

test('discard confirmation closes if a refresh removes the selected receipt', async ({page}) => {
  await page.clock.install();
  const h = await mount(page);
  await ui(page, 'discard').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  h.removeReceipt();
  await page.clock.fastForward(30_000);
  await expect(ui(page, 'empty')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(h.writes).toHaveLength(0);
});

test('switching company replaces the URL with its safe selector and preserves it on reload', async ({page}) => {
  const h = await mount(page, 'zh-HK');
  const path = '/zh-HK/merchant/smeassistant';
  await page.evaluate(url => window.history.replaceState(null, '', url), path + '?company=' + first + '&extra=ignored#old');
  await ui(page, 'company').selectOption(second);
  await expect(page).toHaveURL(origin + path + '?company=' + second);
  await expect(ui(page, 'recipient')).toContainText('Other company');
  await h.reload();
  await expect(ui(page, 'company')).toHaveValue(second);
  await expect(ui(page, 'recipient')).toContainText('Other company');
  expect(h.writes).toHaveLength(0);
});

for (const failure of [404, 503, 'offline'] as const) {
  test(`a ${failure} write clears private data until a fresh owner inbox response`, async ({page}) => {
    const h = await mount(page);
    await expect(ui(page, 'snapshot')).toBeVisible();
    await issue(page);
    await expect(ui(page, 'credential')).toContainText(fixtureCode);
    await ui(page, 'discard').click();
    h.setWriteStatus(failure);
    await ui(page, 'confirm-discard').click();
    await expect(ui(page, 'write-error')).toBeVisible();
    await expect(ui(page, 'snapshot')).toHaveCount(0);
    await expect(ui(page, 'credential')).toHaveCount(0);
    await expect(page.getByRole('dialog', {includeHidden:true})).toHaveCount(0);

    const read = h.holdRead();
    await ui(page, 'refresh').click();
    await read.started;
    try {
      await expect(ui(page, 'snapshot')).toHaveCount(0);
      await expect(ui(page, 'empty')).toHaveCount(0);
    } finally {
      read.release();
    }
    await expect(ui(page, 'snapshot')).toBeVisible();
    await expect(ui(page, 'credential')).toHaveCount(0);
    expect(h.writes.at(-1)).toEqual({action:'discard', merchantId:first, id});
  });
}

test('an incomplete issue acknowledgement clears the inbox before reauthorization', async ({page}) => {
  const h = await mount(page);
  await expect(ui(page, 'snapshot')).toBeVisible();
  h.setWriteStatus('malformed');
  const read = h.holdRead();
  try {
    await issue(page);
    await expect(ui(page, 'write-error')).toBeVisible();
    await expect(ui(page, 'snapshot')).toHaveCount(0);
    await expect(ui(page, 'credential')).toHaveCount(0);
  } finally {
    read.release();
  }
});

test('missing inbox Date hides the raw code, keeps revoke and allows another issue request', async ({page}) => {
  const h = await mount(page);
  await expect(ui(page, 'recipient')).toBeVisible();
  h.setReadDate(null);
  await issue(page);
  await expect(page.getByText('Expiry unconfirmed · Company only')).toBeVisible();
  await expect(ui(page, 'credential')).toHaveCount(0);
  await expect(ui(page, 'copy')).toHaveCount(0);
  await expect(ui(page, 'revoke')).toBeEnabled();

  h.setWriteStatus(429);
  await issue(page);
  await expect(ui(page, 'write-error')).toBeVisible();
  expect(h.writes).toEqual([
    {action:'issue', merchantId:first, branchId:null},
    {action:'issue', merchantId:first, branchId:null},
  ]);
  expect(h.getCopy()).toEqual([]);
});

test('a delayed inbox response spanning expiry keeps revoke and withholds the code until expiry is certain', async ({page}) => {
  await page.clock.install({time: new Date('2099-01-01T00:00:00Z')});
  const h = await mount(page);
  await expect(ui(page, 'recipient')).toBeVisible();
  const read = h.holdRead();
  await issue(page);
  await read.started;
  h.setReadDate('2026-12-13T16:15:54Z');
  await page.clock.fastForward(7_000);
  read.release();

  await expect(page.getByText('Expiry unconfirmed · Company only')).toBeVisible();
  await expect(ui(page, 'credential')).toHaveCount(0);
  await expect(ui(page, 'revoke')).toBeEnabled();
  await expect(ui(page, 'consent')).toBeEnabled();
  await page.clock.fastForward(7_000);
  await expect(page.getByText('Expired · Company only')).toBeVisible();
  await expect(ui(page, 'revoke')).toHaveCount(0);
  expect(h.getCopy()).toEqual([]);
});

test('a later Date-less inbox read clears a previously shown code permanently', async ({page}) => {
  await page.clock.install();
  const h = await mount(page);
  await expect(ui(page, 'recipient')).toBeVisible();
  await issue(page, true);
  await expect(ui(page, 'credential')).toContainText(fixtureCode);
  h.setReadDate(null);
  await page.clock.fastForward(30_000);
  await expect(page.getByText('Expiry unconfirmed · Central')).toBeVisible();
  await expect(ui(page, 'credential')).toHaveCount(0);
  await expect(ui(page, 'revoke')).toBeEnabled();
  h.setReadDate(now);
  await page.clock.fastForward(30_000);
  await expect(page.getByText('Issued · Central')).toBeVisible();
  await expect(ui(page, 'credential')).toHaveCount(0);
});

test('the company selector uses the current authorized name after a rename', async ({page}) => {
  const h = await mount(page);
  const selector = ui(page, 'company');
  await expect(ui(page, 'recipient')).toContainText('Verified recipient');
  await expect(selector.locator('option:checked')).toHaveText('Verified recipient');
  h.setCompanyName('Renamed recipient');
  await ui(page, 'refresh').click();
  await expect(ui(page, 'recipient')).toContainText('Renamed recipient');
  await expect(selector.locator('option:checked')).toHaveText('Renamed recipient');
  await expect(selector).toHaveValue(first);
});

test('copy rechecks expiry even before the next display update', async ({page}) => {
  await mount(page);
  await issue(page);
  await expect(ui(page, 'credential')).toContainText(fixtureCode);
  const result = await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>('[data-testid="sme-owner-copy"]');
    const raw = document.querySelector('[data-testid="sme-owner-credential"] code');
    if (!button || !raw) throw Error('Missing displayed credential');
    const elapsed = performance.now.bind(performance);
    Object.defineProperty(performance, 'now', {value: () => elapsed() + 15 * 60_000 - 500});
    let writes = 0;
    navigator.clipboard.writeText = async () => {writes++;};
    button.click();
    const manualCopy = new Event('copy', {bubbles:true, cancelable:true});
    return {writes, manualAllowed:raw.dispatchEvent(manualCopy)};
  });
  expect(result).toEqual({writes:0, manualAllowed:false});
});
