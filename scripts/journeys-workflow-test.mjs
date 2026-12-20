import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {URL} from 'node:url';

const workflow = await readFile(new URL('../.github/workflows/journeys.yml', import.meta.url), 'utf8');
const evaluate = (expression, github, cancelled = false) =>
  Function('github', 'always', 'cancelled', `return (${expression.trim().replace(/^\$\{\{\s*|\s*\}\}$/g, '')})`)(github, () => true, () => cancelled);
const group = github => {
  const value = workflow.match(/^ {2}group: (.+)$/m)?.[1];
  assert.ok(value, 'workflow must declare its group');
  return value.replace(/\$\{\{(.*?)\}\}/g, (_, expression) => evaluate(expression, github));
};
const travellerPilotVerifyStep = source => {
  const verify = source.split('  verify:')[1]?.split('  connected:')[0];
  if (!verify) return null;
  const lines = verify.split(/\r?\n/);
  const start = lines.indexOf('      - name: Traveller pilot production boundary contracts (owned HTTP fixture)');
  if (start === -1) return null;
  const step = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^ {6}- /.test(lines[index])) break;
    step.push(lines[index]);
  }
  while (step.length && step.at(-1) === '') step.pop();
  return step;
};

test('a stuck old owned Journeys run cannot serialize mandatory acceptance for another source SHA', () => {
  for (const event_name of ['push', 'pull_request']) {
    // Missing properties evaluate to null in the GitHub expression context.
    const context = sha => ({event_name, sha, ref: 'refs/heads/codex/owned-test', event: {pull_request: {number: event_name === 'pull_request' ? 65 : null}}});
    assert.notEqual(group(context('source-a')), group(context('source-b')));
    assert.equal(group(context('source-a')), group(context('source-a')), 'duplicate same-source runs still share one group');
  }
});

test('mandatory browser collection runs after latency failure, but stops when the run is cancelled', () => {
  const condition = workflow.match(/- name: Collect all traveller and private workspace cold\/warm navigation evidence\r?\n\s+if: (.+)/)?.[1];
  assert.ok(condition, 'failure/cancellation behavior must be explicit');
  assert.equal(evaluate(condition, {}, false), true, 'a failed latency step still requires every browser denominator');
  assert.equal(evaluate(condition, {}, true), false, 'cancellation must stop this potentially long collection');
});

test('standalone corresponding source runs its entire Node suite after locked install', () => {
  const step = workflow.split('- name: Rebuild distributed corresponding source')[1]?.split('- uses:')[0];
  assert.ok(step, 'source extraction gate must exist');
  assert.match(step, /npm ci[\s\S]*npm test[\s\S]*npm run build[\s\S]*npm run typecheck/);
});

test('PR CI runs traveller pilot presentation and rollback-only SQL contracts', () => {
  const fixtures = workflow.split('  workspace-fixtures:')[1]?.split('  studio-planning:')[0];
  assert.match(fixtures ?? '', /playwright\.pilot-presentation\.config\.ts/);
  const connected = workflow.split('  connected:')[1]?.split('  auth-mailbox:')[0];
  assert.match(connected ?? '', /traveller_run_lifecycle\.sql/);
  assert.match(connected ?? '', /pilot_interest\.sql/);
  assert.match(connected ?? '', /discovery_metrics\.sql/);
  assert.match(connected ?? '', /KINNSO_PILOT_INTEREST_E2E: '1'\s+run: node scripts\/ci-evidence\.mjs browser/);
  assert.match(connected ?? '', /traveller_pilot_access\.sql/);
});

test('PR CI runs the traveller pilot production boundary contracts in verify', () => {
  const expected = [
    '        run: python -m unittest discover -s ../../scripts -p verify_traveller_pilot_production_test.py -v',
  ];
  assert.deepEqual(
    travellerPilotVerifyStep(workflow),
    expected,
    'the named verify step must contain only the exact owned-fixture invocation',
  );
  const deeperContinuation = workflow.replace(expected[0], `${expected[0]}\n          || true`);
  assert.notEqual(deeperContinuation, workflow);
  assert.notDeepEqual(
    travellerPilotVerifyStep(deeperContinuation),
    expected,
    'deeper-indented YAML continuations must not be ignored',
  );
  const commentedContinuation = workflow.replace(
    expected[0],
    `${expected[0]}\n# decoy comment\n          || true`,
  );
  assert.notDeepEqual(
    travellerPilotVerifyStep(commentedContinuation),
    expected,
    'less-indented comments must not hide a deeper continuation',
  );
  const commentedDecoy = workflow.replace(
    expected[0],
    `${expected[0]}\n        # run: python -m unittest discover -s ../../scripts -p verify_traveller_pilot_production_test.py -v`,
  );
  assert.notDeepEqual(travellerPilotVerifyStep(commentedDecoy), expected);
});

test('PR CI runs the dormant voluntary pilot interest boundary contracts in verify', () => {
  const verify = workflow.split('  verify:')[1]?.split('  connected:')[0] ?? '';
  assert.match(
    verify,
    /^ {6}- name: Dormant voluntary pilot interest boundary contracts \(owned HTTP fixture\)\r?\n {8}run: python -m unittest discover -s \.\.\/\.\.\/scripts -p verify_pilot_interest_production_test\.py -v\r?\n/m,
  );
});

test('operations release assessment is required after collection and retains evidence on rejection',()=>{
 const job=workflow.split('  operations-performance:')[1];
 const gate=job?.split('- name: Enforce the source-bound operations assessment')[1]?.split('- uses:')[0];
 assert.ok(gate,'collector success alone must not pass the operations prerequisite');
 assert.match(gate,/if:.*!cancelled\(\)/);
 assert.match(gate,/assert-operations-assessment\.mjs/);
 assert.match(gate,/GITHUB_SHA/);assert.match(gate,/CANDIDATE_HEAD/);assert.match(gate,/CANDIDATE_BASE/);
 assert.doesNotMatch(gate,/continue-on-error/);
 assert.match(job,/Enforce the source-bound operations assessment[\s\S]*if: always\(\)[\s\S]*journeys-operations-performance/);
 assert.match(job,/fetch-depth: 2/,'the PR mapping needs both verified parents and their trees');
});

test('every owned browser job prepares its mirror before the unchanged complete dependency installer',()=>{
 for(const name of ['workspace-fixtures','studio-planning','connected','auth-mailbox','operations-performance']){
  const job=workflow.split('  '+name+':')[1]?.split(/\n {2}[a-z][a-z-]*:/)[0];
  assert.ok(job,'browser job must exist: '+name);
  const installer=job.indexOf('npm exec playwright install -- --with-deps chromium');
  const mirror=job.indexOf('node scripts/ci-browser-mirror.mjs');
  assert.ok(mirror>=0&&mirror<installer,'mirror preflight must precede full dependency installation: '+name);
  assert.match(job,/KINNSO_CI_RUNNER_ENVIRONMENT:.*runner\.environment/);
  assert.doesNotMatch(job,/continue-on-error/);
 }
 assert.match(workflow.split('  workspace-fixtures:')[1].split('  studio-planning:')[0],/timeout-minutes: 15/);
 assert.match(workflow.split('  operations-performance:')[1],/timeout-minutes: 45/);
});

test('the editorial browser job uses the scoped installer and its locked Playwright version',async()=>{
 const rootWorkflow=await readFile(new URL('../.github/workflows/ci.yml',import.meta.url),'utf8');
 assert.match(rootWorkflow,/KINNSO_CI_RUNNER_ENVIRONMENT:[^\n]*runner\.environment[^\n]*\n\s*run: node apps\/journeys\/scripts\/ci-browser-mirror\.mjs -- pnpm --filter @kinnso\/e2e e2e:install/);
});
