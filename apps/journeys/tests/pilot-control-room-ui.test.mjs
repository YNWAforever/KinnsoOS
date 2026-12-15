import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { transform } from 'esbuild';
import { pilotExecutionReadiness, pilotExportSummary } from '../lib/pilot/readiness.ts';

const jsx = (type, props) => ({ type, props });
const jsxRuntime = { Fragment: Symbol('Fragment'), jsx, jsxs: jsx };
const fakeCrypto = { randomUUID: () => '123e4567-e89b-42d3-a456-426614174123' };
class FixtureFormData {
  constructor(target) { this.values = target?.values ?? {}; }
  get(key) { return Object.hasOwn(this.values, key) ? this.values[key] : null; }
}
const submitEvent = values => ({
  preventDefault() {},
  currentTarget: { values },
  nativeEvent: { submitter: null },
});
function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (node === null || node === undefined || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return textOf(node.props?.children);
}
function findForm(tree, buttonText) {
  return elements(tree).find(node => node.type === 'form' &&
    elements(node).some(child => child.type === 'button' && textOf(child) === buttonText));
}
async function loadUiModule(file, dependencies) {
  const source = await readFile(new URL(file, import.meta.url), 'utf8');
  const { code } = await transform(source, {
    loader: 'tsx', format: 'cjs', target: 'es2022', jsx: 'automatic',
  });
  const module = { exports: {} };
  runInContext(code, createContext({
    module, exports: module.exports, FormData: FixtureFormData, crypto: fakeCrypto,
    require: name => {
      if (name === 'react/jsx-runtime') return jsxRuntime;
      if (Object.hasOwn(dependencies, name)) return dependencies[name];
      throw new Error('Unexpected dependency ' + name);
    },
  }));
  return module.exports;
}
async function pilotUiModules() {
  let locale = 'en';
  const ui = {
    useApp: () => ({
      locale, t: (english, chinese) => locale === 'en' ? english : chinese,
      href: path => '/' + locale + '/' + path,
    }),
  };
  const run = await loadUiModule('../app/travel/pilot/PilotRun.tsx', { '../ui': ui });
  const participants = await loadUiModule('../app/travel/pilot/PilotParticipants.tsx', {
    '../ui': ui, './PilotRun': run,
  });
  return { run, participants, setLocale: value => { locale = value; } };
}

test('acceptance export excludes participant identity, arbitrary text and non-opaque references', () => {
  const exported = pilotExportSummary({
    run: {id:'run', status:'running', dataClassification:'synthetic', candidateReleaseSha:'private@example.test', name:'private name'},
    inviteCode:'secret-code', participants:[{displayLabel:'private participant'}],
    readiness:{stage:'executing', readyToBegin:false, executionComplete:false, blockers:[{code:'required_traveller_not_ready', category:'cohort', messageKey:'pilot.readiness.required_traveller_not_ready', recordId:'private-participant-id'}, {code:'private@example.test',category:'private',messageKey:'private'}]},
    checks:[{code:'one',status:'pass',derived:false,evidenceReference:'ref:123',observedSummary:'private support body'},
      {code:'two',status:'blocked',derived:true,evidenceReference:'private@example.test'}],
  }, '2026-11-07T00:00:00Z');
  const result = JSON.stringify(exported);
  assert.doesNotMatch(result, /secret-code|private/);
  assert.deepEqual(exported.run, {id:'run', status:'running', dataClassification:'synthetic'});
  assert.deepEqual(exported.readiness.blockers, [{code:'required_traveller_not_ready', category:'cohort', messageKey:'pilot.readiness.required_traveller_not_ready'}]);
  assert.equal(exported.checks[0].evidenceReference,'ref:123');
  assert.equal(exported.checks[1].evidenceReference,null);
});
test('traveller acceptance export fails closed on participant fact gaps and excludes auth identities', () => {
  const run = {
    id: 'run', runType: 'traveller', status: 'running', dataClassification: 'synthetic',
    candidateReleaseSha: 'dev', environmentOrigin: 'http://localhost:3000',
    acceptanceStartedAt: '2026-11-07T00:00:00Z', contentConsentVersion: null, contentConsentDigest: null,
  };
  const participants = [1, 2].map(index => ({
    id: 'traveller-' + index, role: 'traveller', cohortRole: 'required_traveller',
    displayLabel: 'Private traveller ' + index, status: 'active', userLinked: true, consentAccepted: true, revision: 1,
  }));
  const passingFacts = participants.map((participant, index) => ({
    runId: 'run', dataClassification: 'synthetic', capturedAt: '2026-11-07T00:00:01Z',
    entityId: participant.id, userId: 'auth-private-' + (index + 1),
  }));
  for (const participantFacts of [
    passingFacts.slice(1),
    passingFacts.map((fact, index) => index === 0 ? { ...fact, capturedAt: run.acceptanceStartedAt } : fact),
    [],
    undefined,
    passingFacts.map(fact => ({ ...fact, userId: 'auth-private-shared' })),
    [...passingFacts, { ...passingFacts[0] }],
  ]) {
    const facts = participantFacts === undefined ? undefined : {
      participants: participantFacts, publications: [], checks: [], submissions: [], notifications: [],
    };
    const readiness = pilotExecutionReadiness({
      run, participants, contentIntakes: [], collaboration: null, checks: [], facts, serverExecutionComplete: true,
    });
    assert.equal(readiness.executionComplete, false);
    const exported = pilotExportSummary({
      run, participants, contentIntakes: [], collaboration: null, checks: [], facts, readiness,
    }, '2026-11-07T00:00:02Z');
    assert.equal(exported.readiness.executionComplete, false);
    assert.equal('facts' in exported, false);
    const serialized = JSON.stringify(exported);
    assert.equal(serialized.includes('auth-private'), false);
    assert.equal(serialized.includes('Private traveller'), false);
    assert.equal(serialized.includes('traveller-1'), false);
  }
  const facts = {
    participants: passingFacts, publications: [], checks: [], submissions: [], notifications: [],
  };
  const input = { run, participants, contentIntakes: [], collaboration: null, checks: [], facts };
  assert.equal(pilotExecutionReadiness({ ...input, serverExecutionComplete: true }).executionComplete, true);
  const missingVerdict = pilotExecutionReadiness(input);
  assert.equal(missingVerdict.executionComplete, false);
  assert.ok(missingVerdict.blockers.some(blocker => blocker.code === 'server_execution_incomplete'));
  const privateVetoFacts = {
    ...facts, rawEmail: 'unconfirmed@example.test', rawConsentDigest: 'd'.repeat(64),
  };
  const vetoed = pilotExecutionReadiness({
    ...input, facts: privateVetoFacts, serverExecutionComplete: false,
  });
  assert.equal(vetoed.executionComplete, false);
  assert.ok(vetoed.blockers.some(blocker => blocker.code === 'server_execution_incomplete'));
  const exported = pilotExportSummary({
    ...input, facts: privateVetoFacts, readiness: vetoed,
  }, '2026-11-07T00:00:02Z');
  assert.equal(exported.readiness.executionComplete, false);
  assert.ok(exported.readiness.blockers.some(blocker => blocker.code === 'server_execution_incomplete'));
  const serialized = JSON.stringify(exported);
  assert.equal(serialized.includes('serverExecutionComplete'), false);
  assert.equal(serialized.includes('unconfirmed@example.test'), false);
  assert.equal(serialized.includes('d'.repeat(64)), false);
});
test('approval requires both exact review values and rejection cannot carry them', async () => {
  const {parseOpsPilotCommand} = await import('../lib/contracts/pilot.ts');
  const base = {type:'reviewContentIntake', id:'11111111-1111-4111-8111-111111111111', expectedRevision:2, decision:'approve', reason:'Reviewed'};
  assert.throws(() => parseOpsPilotCommand(base), /INVALID/);
  assert.deepEqual(parseOpsPilotCommand({...base, expectedDraftRevision:3, expectedContentDigest:'a'.repeat(64)}),
    {...base, expectedDraftRevision:3, expectedContentDigest:'a'.repeat(64)});
  assert.throws(() => parseOpsPilotCommand({...base, decision:'reject', expectedDraftRevision:3, expectedContentDigest:'a'.repeat(64)}), /INVALID/);
});

import {parsePilotParticipantCommand} from '../lib/contracts/pilot.ts';

test('withdrawal requires the exact displayed participant and revision',()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const command={type:'withdrawParticipation',requestId:id,runId:id,participantId:id,expectedRevision:2};
 assert.deepEqual(parsePilotParticipantCommand(command),command);
 assert.throws(()=>parsePilotParticipantCommand({type:command.type,requestId:id}));
});

test('traveller run creation and setup expose traveller option and omit content consent', async () => {
  const modules = await pilotUiModules();
  const commands = [];
  const confirm = (...args) => { commands.push(args[0]); };
  const readiness = { stage: 'setup_incomplete', readyToBegin: false, executionComplete: false, blockers: [] };
  let tree = modules.run.PilotRun({
    snapshot: { run: null, participants: [], readiness }, canWrite: true, confirm,
  });
  let form = findForm(tree, 'Create pilot run');
  const typeSelect = elements(form).find(node => node.type === 'select' && node.props.name === 'runType');
  assert.deepEqual(elements(typeSelect).filter(node => node.type === 'option').map(node => node.props.value),
    ['collaboration','walk','traveller']);
  assert.equal(textOf(elements(typeSelect).find(node => node.props.value === 'traveller')), 'Traveller-only pilot');
  form.props.onSubmit(submitEvent({
    name: 'Traveller pilot', runType: 'traveller', classification: 'real',
    sha: 'a'.repeat(40), origin: 'https://pilot.example',
  }));
  assert.equal(commands.at(-1).type, 'createRun');
  assert.equal(commands.at(-1).runType, 'traveller');
  form.props.onSubmit(submitEvent({
    name: 'Collaboration pilot', runType: 'collaboration', classification: 'real',
    sha: 'a'.repeat(40), origin: 'https://pilot.example',
  }));
  assert.equal(Object.hasOwn(commands.at(-1), 'runType'), false);
  modules.setLocale('zh-HK');
  tree = modules.run.PilotRun({ snapshot: { run: null, participants: [], readiness }, canWrite: true, confirm });
  const localizedSelect = elements(findForm(tree, '建立試行計劃')).find(node => node.type === 'select' && node.props.name === 'runType');
  assert.equal(textOf(elements(localizedSelect).find(node => node.props.value === 'traveller')), '只限旅客試行計劃');

  modules.setLocale('en');
  const draft = {
    id: 'run-1', runType: 'traveller', status: 'draft', revision: 2,
    dataClassification: 'real', candidateReleaseSha: 'a'.repeat(40), environmentOrigin: 'https://pilot.example',
    acceptanceStartedAt: null,
  };
  tree = modules.run.PilotRun({
    snapshot: { run: draft, participants: [], readiness }, canWrite: true, confirm,
  });
  form = findForm(tree, 'Configure run');
  const travellerInputs = elements(form).filter(node => node.type === 'input').map(node => node.props.name);
  assert.equal(travellerInputs.includes('contentConsentVersion'), false);
  assert.equal(travellerInputs.includes('contentConsentDigest'), false);
  form.props.onSubmit(submitEvent({
    participationNoticeVersion: 'participation-v1', participationNoticeDigest: 'a'.repeat(64),
    privacyNoticeVersion: 'privacy-v1', privacyNoticeDigest: 'b'.repeat(64),
    coordinatorReference: 'coord', supportOwnerReference: 'support', privacyOwnerReference: 'privacy',
    alertOwnerReference: 'alerts', privateChannelReference: 'channel',
  }));
  assert.equal(Object.hasOwn(commands.at(-1), 'contentConsentVersion'), false);
  assert.equal(Object.hasOwn(commands.at(-1), 'contentConsentDigest'), false);

  tree = modules.run.PilotRun({
    snapshot: { run: { ...draft, runType: 'collaboration' }, participants: [], readiness }, canWrite: true, confirm,
  });
  form = findForm(tree, 'Configure run');
  const collaborationInputs = elements(form).filter(node => node.type === 'input').map(node => node.props.name);
  assert.equal(collaborationInputs.includes('contentConsentVersion'), true);
  assert.equal(collaborationInputs.includes('contentConsentDigest'), true);
  form.props.onSubmit(submitEvent({
    participationNoticeVersion: 'participation-v1', participationNoticeDigest: 'a'.repeat(64),
    privacyNoticeVersion: 'privacy-v1', privacyNoticeDigest: 'b'.repeat(64),
    contentConsentVersion: 'content-v1', contentConsentDigest: 'c'.repeat(64),
    coordinatorReference: 'coord', supportOwnerReference: 'support', privacyOwnerReference: 'privacy',
    alertOwnerReference: 'alerts', privateChannelReference: 'channel',
  }));
  assert.equal(commands.at(-1).contentConsentVersion, 'content-v1');
  assert.equal(commands.at(-1).contentConsentDigest, 'c'.repeat(64));
});

test('traveller participant form fixes role and cohort, caps six slots and hides collaboration', async () => {
  const modules = await pilotUiModules();
  const commands = [];
  const confirm = (...args) => { commands.push(args[0]); };
  const run = { id: 'run-1', runType: 'traveller', status: 'recruiting', revision: 2 };
  const snapshot = {
    run, participants: [], contentIntakes: [], collaboration: null, checks: [],
    readiness: { stage: 'setup_incomplete', readyToBegin: false, executionComplete: false, blockers: [] },
  };
  let tree = modules.participants.PilotParticipants({ snapshot, canWrite: true, regular: true, confirm });
  assert.match(textOf(tree), /up to six required traveller slots.*4–6 travellers/i);
  assert.equal(textOf(tree).includes('Campaign collaboration'), false);
  assert.equal(elements(tree).some(node => node.type === 'select'), false);
  let form = findForm(tree, 'Add participant slot');
  form.props.onSubmit(submitEvent({ label: 'Traveller A' }));
  assert.equal(commands.at(-1).type, 'addParticipant');
  assert.equal(commands.at(-1).role, 'traveller');
  assert.equal(commands.at(-1).cohortRole, 'required_traveller');
  assert.equal(commands.at(-1).displayLabel, 'Traveller A');

  modules.setLocale('zh-HK');
  tree = modules.participants.PilotParticipants({ snapshot, canWrite: true, regular: true, confirm });
  assert.match(textOf(tree), /最多可設六個必要旅客名額.*4 至 6 位旅客/);
  assert.equal(textOf(tree).includes('活動協作'), false);

  modules.setLocale('en');
  const six = Array.from({ length: 6 }, (_, index) => ({
    id: 'traveller-' + index, role: 'traveller', cohortRole: 'required_traveller',
    displayLabel: 'Traveller', status: 'completed', userLinked: true, consentAccepted: true, revision: 1,
  }));
  tree = modules.participants.PilotParticipants({
    snapshot: { ...snapshot, participants: six }, canWrite: true, regular: true, confirm,
  });
  assert.equal(findForm(tree, 'Add participant slot'), undefined);
  tree = modules.participants.PilotParticipants({
    snapshot: { ...snapshot, participants: [...six.slice(0, 5), { ...six[0], id: 'withdrawn-1', status: 'withdrawn' }] },
    canWrite: true, regular: true, confirm,
  });
  assert.ok(findForm(tree, 'Add participant slot'));

  tree = modules.participants.PilotParticipants({
    snapshot: { ...snapshot, run: { ...run, runType: 'collaboration' } }, canWrite: true, regular: true, confirm,
  });
  assert.equal(textOf(tree).includes('Campaign collaboration'), true);
  assert.ok(elements(tree).some(node => node.type === 'select' && node.props.name === 'role'));
  assert.ok(elements(tree).some(node => node.type === 'select' && node.props.name === 'cohort'));
  form = findForm(tree, 'Add participant slot');
  form.props.onSubmit(submitEvent({ role: 'creator', cohort: 'required', label: 'Creator A' }));
  assert.equal(commands.at(-1).role, 'creator');
  assert.equal(commands.at(-1).cohortRole, 'required_creator');
});

function mountHooked(component, props) {
  const slots = { state: [], refs: [], effects: [] };
  let frame = null;
  let tree;
  const react = {
    useState(initial) {
      const current = frame;
      const index = current.cursor++;
      if (!(index in slots.state)) slots.state[index] = typeof initial === 'function' ? initial() : initial;
      return [slots.state[index], value => {
        const next = typeof value === 'function' ? value(slots.state[index]) : value;
        if (!Object.is(slots.state[index], next)) { slots.state[index] = next; current.dirty = true; }
      }];
    },
    useRef(initial) {
      const index = frame.cursor++;
      return slots.refs[index] ?? (slots.refs[index] = { current: initial });
    },
    useEffect(work, deps) {
      const index = frame.cursor++;
      const previous = slots.effects[index];
      if (!previous || deps.some((value, at) => !Object.is(value, previous.deps[at]))) {
        frame.pending.push({ index, work, deps, previous });
      }
    },
  };
  function render() {
    for (let pass = 0; pass < 12; pass++) {
      const current = { cursor: 0, dirty: false, pending: [] };
      frame = current;
      tree = component(props);
      frame = null;
      for (const effect of current.pending) {
        effect.previous?.cleanup?.();
        const cleanup = effect.work();
        slots.effects[effect.index] = { deps: effect.deps, cleanup };
      }
      if (!current.dirty) return tree;
    }
    throw new Error('Component did not settle');
  }
  return { render, react };
}

test('control room hides content review for traveller runs while preserving it for collaboration', async () => {
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const sentinels = {
    Participants: function PilotParticipants() {}, ContentReview: function PilotContentReview() {},
    Checks: function PilotChecks() {}, Run: function PilotRun() {}, Walk: function WalkFieldPilot() {},
  };
  for (const [runType, expectsContentReview] of [['traveller', false], ['collaboration', true]]) {
    let current = {
      run: { id: 'run-1', runType, status: 'running', revision: 1 },
      participants: [], contentIntakes: [], collaboration: null, checks: [],
      readiness: { stage: 'executing', readyToBegin: false, executionComplete: false, blockers: [] },
    };
    const dependencies = {
      'next/link': { __esModule: true, default: 'a' },
      '../../../lib/contracts/pilot': { parseOpsPilotCommand: command => command },
      '../../../lib/ops/repository': { ops: { routing: async () => ({ ok: true, data: { canAssign: false } }) } },
      '../../../lib/pilot/blockers': { pilotBlockerCopy: () => null },
      '../../../lib/pilot/readiness': { pilotExportSummary: value => value },
      '../../../lib/pilot/repository': { opsPilot: {
        selectActor() {}, pending: () => null,
        get: async () => ({ ok: true, data: current }),
        recoverableCommand: async () => ({ ok: false }),
      } },
      '../../../lib/trips/local-drafts': { subscribeAccountInvalidation: () => () => {} },
      '../ui': { Modal: function Modal() {}, useApp: () => ({ t: english => english, href: path => '/' + path }) },
      './WalkFieldPilot': { WalkFieldPilot: sentinels.Walk },
      './PilotParticipants': { PilotParticipants: sentinels.Participants },
      './PilotContentReview': { PilotContentReview: sentinels.ContentReview },
      './PilotChecks': { PilotChecks: sentinels.Checks },
      './PilotRun': {
        PilotRun: sentinels.Run,
        stageLabels: Object.fromEntries(['setup_incomplete','ready_to_begin','executing','execution_complete','completed','blocked']
          .map(stage => [stage, [stage, stage]])),
      },
    };
    const source = await readFile(new URL('../app/travel/pilot/PilotControlRoom.tsx', import.meta.url), 'utf8');
    const { code } = await transform(source, { loader: 'tsx', format: 'cjs', target: 'es2022', jsx: 'automatic' });
    const module = { exports: {} };
    const reactBridge = {};
    const reactModule = {
      useState: (...args) => reactBridge.useState(...args),
      useRef: (...args) => reactBridge.useRef(...args),
      useEffect: (...args) => reactBridge.useEffect(...args),
    };
    runInContext(code, createContext({
      module, exports: module.exports, FormData: FixtureFormData, crypto: fakeCrypto,
      require: name => {
        if (name === 'react') return reactModule;
        if (name === 'react/jsx-runtime') return jsxRuntime;
        if (Object.hasOwn(dependencies, name)) return dependencies[name];
        throw new Error('Unexpected dependency ' + name);
      },
    }));
    const shell = module.exports.PilotControlRoom({ actorId: 'actor-1', enabled: true, runId: null });
    const mounted = mountHooked(shell.type, shell.props);
    Object.assign(reactBridge, mounted.react);
    mounted.render();
    await tick();
    const tree = mounted.render();
    const nodes = elements(tree);
    assert.ok(nodes.some(node => node.type === sentinels.Participants));
    assert.equal(nodes.some(node => node.type === sentinels.ContentReview), expectsContentReview, runType);
    assert.ok(nodes.some(node => node.type === sentinels.Checks));
    assert.equal(nodes.some(node => node.type === sentinels.Walk), false);
  }
});
