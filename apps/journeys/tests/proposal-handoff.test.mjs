import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createContext, runInContext} from 'node:vm';
import {build, transform} from 'esbuild';
import {parseAgentDraft} from '../lib/agent-connect/draft.ts';
import {guestTripFromProposal} from '../lib/agent-connect/proposal-review.ts';
import {tripGuideMatchPlaceIds} from '../lib/trips/match-place-ids.ts';

const handoffPath = new URL('../lib/agent-connect/proposal-handoff.ts', import.meta.url);
async function loadHandoff() {
  if (!existsSync(handoffPath)) return {};
  const result = await build({
    entryPoints: [handoffPath.pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const handoff = await loadHandoff();

const sourceUrl = 'https://www.kinnso.ai/en/places/tokyo-tower';
const placeId = '005bf5f4-35a4-5a6a-b206-039042ceec2c';
const secondPlaceId = 'edade34e-75b1-5aba-a31b-da600c8789c4';

function tripReview() {
  const draft = parseAgentDraft({
    version: 1,
    kind: 'trip',
    title: 'Tokyo walk',
    city: 'Tokyo',
    summary: 'Two stops with separate notes',
    stops: [
      {name: 'Same', note: 'First note', sourceUrl},
      {name: 'Same', note: 'Second note'},
    ],
  });
  return {
    draft,
    revision: 3,
    associations: [
      {stopIndex: 0, placeId, title: 'Tokyo Tower', city: 'Tokyo', country: 'Japan', cityId: 'Q1490'},
      {stopIndex: 1, placeId: secondPlaceId, title: 'Second Place', city: 'Tokyo', country: 'Japan', cityId: 'Q1490'},
    ],
  };
}

function watchBrowserWrites() {
  const writes = {location: 0, history: 0, cookie: 0, localStorage: 0, sessionStorage: 0, indexedDB: 0};
  const previous = {
    window: globalThis.window,
    location: globalThis.location,
    history: globalThis.history,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    indexedDB: globalThis.indexedDB,
  };
  const storage = kind => ({
    getItem() { return null; },
    setItem() { writes[kind]++; },
    removeItem() { writes[kind]++; },
    clear() { writes[kind]++; },
  });
  const location = {
    href: 'https://kinnso.test/en/connect-ai',
    pathname: '/en/connect-ai',
    search: '',
    assign() { writes.location++; },
    replace() { writes.location++; },
  };
  const history = {
    state: null,
    pushState() { writes.history++; },
    replaceState() { writes.history++; },
  };
  const document = {
    get cookie() { return ''; },
    set cookie(value) { writes.cookie++; void value; },
  };
  globalThis.window = new EventTarget();
  globalThis.location = location;
  globalThis.history = history;
  globalThis.document = document;
  globalThis.localStorage = storage('localStorage');
  globalThis.sessionStorage = storage('sessionStorage');
  globalThis.indexedDB = {open() { writes.indexedDB++; return {}; }};
  return {
    writes,
    restore() {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
    },
  };
}

test('staging a trip review writes no URL, history, cookie, web storage or IndexedDB record', () => {
  assert.equal(typeof handoff.stageProposalHandoff, 'function');
  const browser = watchBrowserWrites();
  try {
    const review = tripReview();
    handoff.stageProposalHandoff(review, {actorId: null, kind: 'trip'});
    assert.deepEqual(browser.writes, {location: 0, history: 0, cookie: 0, localStorage: 0, sessionStorage: 0, indexedDB: 0});
    const consumed = handoff.consumeProposalHandoff({actorId: null, kind: 'trip'});
    assert.deepEqual(consumed.draft.stops.map(stop => stop.name), ['Same', 'Same']);
    assert.deepEqual(consumed.draft.stops.map(stop => stop.note), ['First note', 'Second note']);
    assert.equal(consumed.draft.stops[0].sourceUrl, sourceUrl);
    assert.equal(consumed.draft.stops[1].sourceUrl, undefined);
    assert.deepEqual(consumed.associations.map(choice => choice.placeId), [placeId, secondPlaceId]);
    assert.equal(handoff.consumeProposalHandoff({actorId: null, kind: 'trip'}), null);
    assert.deepEqual(browser.writes, {location: 0, history: 0, cookie: 0, localStorage: 0, sessionStorage: 0, indexedDB: 0});
  } finally {
    handoff.clearProposalHandoff?.();
    browser.restore();
  }
});

test('a trip handoff stays scoped to the current identity and allowed routes', () => {
  assert.equal(typeof handoff.retainProposalHandoffForRoute, 'function');
  const review = tripReview();
  handoff.stageProposalHandoff(review, {actorId: 'actor-A', kind: 'trip'});
  handoff.retainProposalHandoffForRoute('workroom/plan', 'actor-A');
  assert.equal(handoff.consumeProposalHandoff({actorId: 'actor-B', kind: 'trip'}), null);
  handoff.stageProposalHandoff(review, {actorId: 'actor-A', kind: 'trip'});
  handoff.retainProposalHandoffForRoute('explore', 'actor-A');
  assert.equal(handoff.consumeProposalHandoff({actorId: 'actor-A', kind: 'trip'}), null);
  handoff.stageProposalHandoff(review, {actorId: null, kind: 'trip'});
  handoff.retainProposalHandoffForRoute('connect-ai', null);
  const consumed = handoff.consumeProposalHandoff({actorId: null, kind: 'trip'});
  assert.equal(consumed.draft.title, 'Tokyo walk');
  handoff.clearProposalHandoff();
});

const handoffSource = await readFile(new URL('../app/workroom/TripDraftHandoff.tsx', import.meta.url), 'utf8');
const compiledHandoff = await transform(handoffSource, {loader: 'tsx', format: 'cjs', jsx: 'automatic', target: 'es2022'});

function proposalTrip() {
  return guestTripFromProposal(
    tripReview().draft,
    tripReview().associations,
    {id: 'proposal-trip', ownerId: 'guest-owner'},
    'en',
    'UTC',
  );
}

function tripHandoff(props) {
  const writes = [], reads = [];
  const contexts = new Map();
  let current = null, tree;
  const react = {
    useState(initial) {
      const index = current.cursor++;
      const slot = current.hooks[index] ?? (current.hooks[index] = {value: typeof initial === 'function' ? initial() : initial});
      return [slot.value, value => { slot.value = typeof value === 'function' ? value(slot.value) : value; }];
    },
    useRef(initial) {
      const index = current.cursor++;
      return current.hooks[index] ?? (current.hooks[index] = {current: initial});
    },
    useEffect(work, deps) {
      const index = current.cursor++;
      const old = current.hooks[index];
      if (!old || !deps || deps.some((value, offset) => !Object.is(value, old.deps?.[offset]))) {
        current.hooks[index] = {work, deps: deps ?? [], cleanup: old?.cleanup, pending: true};
      } else old.work = work;
    },
    useId() { return 'handoff-id'; },
  };
  const jsx = (type, elementProps) => ({type, props: elementProps ?? {}});
  const module = {exports: {}};
  runInContext(compiledHandoff.code, createContext({
    module, exports: module.exports, crypto, Intl, AbortController, structuredClone,
    require: name => {
      if (name === 'react') return react;
      if (name === 'react/jsx-runtime') return {jsx, jsxs: jsx};
      if (name === 'next/link') return {__esModule: true, default: 'a'};
      if (name === '../travel/ui') return {useApp: () => ({t: (en) => en, href: path => '/en/' + path, locale: 'en', journeyFlowEnabled: false}), Modal: 'dialog'};
      if (name === '../travel/GuestPlanner') return {GuestPlanner: props => ({type: 'guest-planner', props})};
      if (name === '../travel/UnsavedDraftGuard') return {useUnsavedDraftGuard() {}};
      if (name === '../../lib/trips/guest-drafts') return {
        presentationLocaleFields: () => ({}),
        readGuestTrips: () => new Promise((resolve, reject) => reads.push({resolve, reject})),
        saveGuestTrip: (trip, signal) => new Promise((resolve, reject) => writes.push({trip: structuredClone(trip), signal, resolve, reject})),
      };
      if (name === '../../lib/trips/local-drafts') return {subscribeAccountInvalidation: () => () => {}};
      if (name === '../../lib/studio/manual-trip') return {prepareManualTripDraft() { throw Error('manual form'); }};
      if (name === '../../lib/studio/starter-trip-save') return {reviewStarterTripSave() { throw Error('starter'); }};
      if (name === '../../lib/studio/traveller-copy') return {travellerLanguage: locale => locale, travellerCopy: t => t};
      if (name === '../../lib/studio/planner-timezone') return {plannerTimezone: (_destination, device) => device || 'UTC'};
      if (name === '../../lib/trips/input-validation') return {tripScheduleIssue: () => null};
      if (name === '../../lib/studio/contracts') return {sameValue: (left, right) => JSON.stringify(left) === JSON.stringify(right)};
      if (name === '../../lib/journey-flow/client') return {recordDeviceTripSaved() {}};
      throw Error('Unexpected dependency ' + name);
    },
  }));
  function expand(node, path) {
    if (Array.isArray(node)) return node.map((child, index) => expand(child, path + '[' + index + ']'));
    if (!node || typeof node !== 'object') return node;
    if (typeof node.type === 'function') {
      const childPath = path + '/' + node.type.name;
      const context = contexts.get(childPath) ?? {hooks: [], cursor: 0};
      contexts.set(childPath, context);
      context.cursor = 0;
      const previous = current;
      current = context;
      let result;
      try { result = node.type(node.props); }
      finally { current = previous; }
      return expand(result, childPath);
    }
    return {...node, props: {...node.props, children: expand(node.props?.children, path)}};
  }
  function render() {
    tree = expand({type: module.exports.TripDraftHandoff, props: {actorId: null, initialNote: '', ...props}}, 'root');
    for (const context of contexts.values()) {
      for (const slot of context.hooks) if (slot?.pending) {
        slot.pending = false;
        slot.cleanup?.();
        const cleanup = slot.work();
        if (typeof cleanup === 'function') slot.cleanup = cleanup;
      }
    }
    return tree;
  }
  function elements(node) {
    if (arguments.length === 0) node = tree;
    if (!node || typeof node !== 'object') return [];
    return [node, ...[node.props?.children].flat(Infinity).flatMap(child => elements(child))];
  }
  const text = () => elements().flatMap(node => [node.props?.children].flat(Infinity)).filter(value => typeof value === 'string').join(' ');
  render();
  render();
  return {
    render,
    elements,
    text,
    writes,
    reads,
    button: name => elements().find(node => node.type === 'button' && node.props.children === name),
    checkbox: () => elements().find(node => node.type === 'input' && node.props.type === 'checkbox'),
  };
}

test('the first proposal save is refused until device consent and then reads back notes, references and Places', async () => {
  const draft = proposalTrip();
  const view = tripHandoff({proposalDraft: draft});
  assert.match(view.text(), /Two stops with separate notes/);
  assert.deepEqual(view.elements().filter(node => node.type === 'textarea').map(node => node.props.value), ['First note', 'Second note']);
  assert.equal(view.elements().some(node => node.type === 'a' && node.props.href === sourceUrl), true);
  assert.doesNotMatch(view.text(), /Device draft saved/);
  assert.match(view.text(), /Anyone using this browser can open device drafts/);
  const save = view.button('Save itinerary on this device');
  assert.ok(save, 'proposal prefill must use the existing explicit device save');
  assert.equal(save.props.disabled, true);
  save.props.onClick();
  view.render();
  assert.equal(view.writes.length, 0);
  view.checkbox().props.onChange({target: {checked: true}});
  view.render();
  view.button('Save itinerary on this device').props.onClick();
  view.render();
  assert.equal(view.writes.length, 1);
  assert.equal(view.writes[0].trip.days[0].stops[0].travellerNote, 'First note');
  assert.equal(view.writes[0].trip.days[0].stops[1].travellerNote, 'Second note');
  assert.equal(view.writes[0].trip.days[0].stops[0].proposalSourceUrl, sourceUrl);
  assert.deepEqual(tripGuideMatchPlaceIds(view.writes[0].trip), [placeId, secondPlaceId].sort());
  assert.equal(view.writes[0].trip.timezone, draft.timezone);
  view.writes[0].resolve();
  await new Promise(resolve => setImmediate(resolve));
  view.reads.at(-1).resolve([structuredClone(view.writes[0].trip)]);
  await new Promise(resolve => setImmediate(resolve));
  view.render();
  const planner = view.elements().find(node => node.type === 'guest-planner');
  assert.ok(planner, 'a confirmed save reopens the saved-device editor');
  assert.equal(planner.props.initialDraft.proposal.origin, 'assistant-proposal');
  assert.equal(planner.props.initialDraft.days[0].stops[0].proposalSourceUrl, sourceUrl);
});

test('a missing proposal handoff asks the traveller to reopen it and does not rebuild the trip', () => {
  const view = tripHandoff({proposalMissing: true});
  const missing = view.text();
  assert.match(missing, /Reopen the proposal from Connect your AI or the private inbox/);
  assert.doesNotMatch(missing, /Tokyo walk/);
  assert.equal(view.writes.length, 0);
});
