import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { transform } from 'esbuild';

const tick = () => new Promise(resolve => setImmediate(resolve));

async function harness(fetchImpl, app = { t: en => en, href: path => '/en/' + path }, props = {}) {
  const source = await readFile(new URL('../app/travel/CreatorPerformance.tsx', import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' });
  const states = [], effects = [];
  let cursor = 0, tree;
  const hooks = {
    useState(value) { const i = cursor++; if (!(i in states)) states[i] = typeof value === 'function' ? value() : value; return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }]; },
    useEffect(work, deps) { const i = cursor++, old = effects[i]; if (!old || deps.some((value, j) => !Object.is(value, old.deps[j]))) effects[i] = { work, deps, pending: true }; },
    useCallback(fn) { return fn; },
  };
  const jsx = (type, props) => ({ type, props });
  const module = { exports: {} };
  runInContext(compiled.code, createContext({
    module, exports: module.exports, console, crypto,
    fetch: fetchImpl,
    require(name) {
      if (name === 'react') return hooks;
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      if (name === 'next/link') return { __esModule: true, default: 'a' };
      if (name === './ui') return { useApp: () => app };
      throw Error(name);
    },
  }));
  function render() {
    cursor = 0;
    tree = module.exports.CreatorPerformance(props);
    for (const effect of effects) if (effect?.pending) { effect.pending = false; effect.work(); }
  }
  const elements = (node = tree, seen = new Set()) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return [];
    seen.add(node);
    return [node, ...[node.props?.children].flat(Infinity).flatMap(child => elements(child, seen))];
  };
  const text = (node, seen = new Set()) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (!node || typeof node !== 'object' || seen.has(node)) return '';
    seen.add(node);
    return [node.props?.children].flat(Infinity).map(child => text(child, seen)).join(' ');
  };
  render(); await tick(); render(); await tick(); render();
  return { render, elements, text: () => text(tree) };
}

const payload = (guides) => ({
  generatedAt: '2026-11-17T00:00:00Z',
  guides,
  totals: {
    guides: guides.length,
    verified: guides.filter(row => row.verified).length,
    saves: guides.reduce((sum, row) => sum + row.saves, 0),
    contributions: guides.reduce((sum, row) => sum + row.contributions, 0),
    points: guides.reduce((sum, row) => sum + row.points, 0),
  },
  notes: [
    'Counts are aggregates for your own guides only; no traveller identities are exposed.',
    'Saves come from guide bookmarks; contributions are your creator events. Traveller analytics is not yet populated, so view metrics are not reported here rather than shown as zero.',
    'Small numbers are not statistically meaningful; read them as activity, not performance.',
  ],
});

test('real guide activity shows totals and an honest next step based on status', async () => {
  const rows = [
    { id: '11111111-1111-4111-8111-111111111111', title: 'Draft route', status: 'draft', synthetic: false, verified: false, saves: 0, saves30d: 0, contributions: 0, points: 0 },
    { id: '22222222-2222-4222-8222-222222222222', title: 'Live route', status: 'published', synthetic: false, verified: false, saves: 4, saves30d: 2, contributions: 1, points: 10 },
    { id: '33333333-3333-4333-8333-333333333333', title: 'Verified route', status: 'published', synthetic: false, verified: true, saves: 9, saves30d: 3, contributions: 2, points: 20 },
  ];
  const h = await harness(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: payload(rows) }) }));
  assert.match(h.text(), /3 guides · 1 verified · 13 saves · 3 contributions \(30 points\)/);
  const links = h.elements().filter(node => node.type === 'a');
  assert.ok(links.some(node => node.props.href === '/en/studio/guides/11111111-1111-4111-8111-111111111111/edit' && node.props.children === 'Finish draft'));
  assert.ok(links.some(node => node.props.href === '/en/studio/guides/22222222-2222-4222-8222-222222222222/edit' && node.props.children === 'Review content'));
  assert.ok(!links.some(node => node.props.href === '/en/studio/guides/33333333-3333-4333-8333-333333333333/edit'));
  assert.match(h.text(), /Counts cover your own guides only/);
});

test('an empty creator gets a direct first-guide action, not invented performance', async () => {
  const h = await harness(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: payload([]) }) }));
  assert.match(h.text(), /Publish a guide to start collecting activity/);
  assert.ok(h.elements().some(node => node.type === 'a' && node.props.href === '/en/studio/guides/new' && node.props.children === 'Create your first guide'));
  assert.equal(h.elements().filter(node => node.type === 'table').length, 0);
});

test('the panel works outside the app provider and keeps the page locale', async () => {
  const h = await harness(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, data: payload([]) }) }), null, { locale: 'zh-HK' });
  assert.match(h.text(), /發布攻略後就會開始累積活動/);
  assert.ok(h.elements().some(node => node.type === 'a' && node.props.href === '/zh-HK/studio/guides/new' && node.props.children === '建立第一篇攻略'));
});

test('a creator without access hides the activity panel rather than showing an error', async () => {
  const h = await harness(async () => ({ ok: false, status: 403, json: async () => ({ ok: false }) }));
  assert.equal(h.text().trim(), '');
  assert.equal(h.elements().length, 0);
});

test('the dashboard and insights page both render the real activity panel', async () => {
  const workspace = await readFile(new URL('../app/travel/CreatorWorkspace.tsx', import.meta.url), 'utf8');
  const insights = await readFile(new URL('../app/[locale]/studio/insights/page.tsx', import.meta.url), 'utf8');
  assert.match(workspace, /import \{CreatorPerformance\} from '\.\/CreatorPerformance'/);
  assert.match(workspace, /CreatorBookingInbox/);
  assert.match(workspace, /path==='studio'&&!showConfirm&&<><CreatorBookingInbox\/><CreatorPerformance\/><\/>/);
  assert.match(insights, /import \{CreatorPerformance\} from '\.\.\/\.\.\/\.\.\/travel\/CreatorPerformance'/);
  assert.match(insights, /<CreatorPerformance locale=\{locale\}\/>/);
});
