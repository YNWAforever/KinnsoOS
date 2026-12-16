import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

const target = verifyTestTarget();
const args = [
  ...(target.dockerHost ? ['--host', target.dockerHost] : []),
  'exec', '-i', target.identity.dbId, 'psql', '-XqAt', '-U', 'postgres', '-d', 'postgres',
  '-v', 'ON_ERROR_STOP=1',
];

function runSql(statement) {
  return new Promise(resolve => {
    const child = spawn('docker', args, { windowsHide: true, signal: AbortSignal.timeout(30_000) });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.on('error', error => { stderr += `${error.message}\n`; });
    child.stdin.on('error', error => { stderr += `${error.message}\n`; });
    child.on('close', code => resolve({ code, stdout: stdout.trim(), stderr }));
    child.stdin.end(`set statement_timeout = '20s';\n${statement}\n`);
  });
}

async function sql(statement) {
  const result = await runSql(statement);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

async function createActor(context) {
  const actor = randomUUID();
  context.after(() => sql(`delete from auth.users where id = '${actor}';`));
  await sql(`
    insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
    values ('${actor}', '${actor}@example.invalid', now(), '{}', '{}');
  `);
  return actor;
}

function joinInterest(actor, revision, language) {
  return `select public.apply_kinnso_pilot_interest('${actor}', 'join', ${revision},
    '${language}', 'current', repeat('a', 64));`;
}

async function ownState(actor) {
  return JSON.parse(await sql(`
    set role service_role;
    select public.get_kinnso_pilot_interest('${actor}');
  `));
}

function waitFor(condition, failure) {
  return `
    do $wait$
    begin
      for attempt in 1..200 loop
        perform pg_stat_clear_snapshot();
        if ${condition} then return; end if;
        perform pg_sleep(0.05);
      end loop;
      raise exception '${failure}';
    end
    $wait$;
  `;
}

async function race(actor, first, competingJoin) {
  const holder = `pilot-interest-holder-${actor}`;
  const waiter = `pilot-interest-waiter-${actor}`;
  const [winner, loser] = await Promise.all([
    runSql(`
      begin isolation level read committed;
      set local role service_role;
      ${first}
      reset role;
      set local application_name = '${holder}';
      ${waitFor(`exists (
        select 1 from pg_stat_activity
        where application_name = '${waiter}' and pg_backend_pid() = any(pg_blocking_pids(pid))
      )`, 'competing join never blocked on the first write')}
      commit;
    `),
    runSql(`
      begin isolation level read committed;
      set local application_name = '${waiter}';
      ${waitFor(`exists (
        select 1 from pg_stat_activity where application_name = '${holder}'
      )`, 'first write never reached the open transaction')}
      set local role service_role;
      ${competingJoin}
      commit;
    `),
  ]);
  assert.equal(winner.code, 0, winner.stderr);
  assert.equal(loser.code, 3, loser.stderr);
  assert.match(loser.stderr, /^ERROR:\s+revision_conflict\s*$/m);
  return JSON.parse(winner.stdout);
}

test('competing revision-zero joins commit one opt-in', async context => {
  const actor = await createActor(context);
  const state = await race(actor, joinInterest(actor, 0, 'en'), joinInterest(actor, 0, 'zh-HK'));

  assert.equal(state.status, 'interested');
  assert.equal(state.revision, 1);
  assert.equal(state.chosenLanguage, 'en');
  assert.deepEqual(await ownState(actor), state);
});

test('a stale join queued behind withdrawal leaves the tombstone intact', async context => {
  const actor = await createActor(context);
  await sql(`set role service_role;\n${joinInterest(actor, 0, 'en')}`);
  const withdraw = `select public.apply_kinnso_pilot_interest('${actor}', 'withdraw', 1);`;
  const state = await race(actor, withdraw, joinInterest(actor, 1, 'zh-HK'));

  assert.equal(state.status, 'withdrawn');
  assert.equal(state.revision, 2);
  assert.equal(state.chosenLanguage, null);
  assert.equal(state.noticeVersion, null);
  assert.equal(state.noticeDigest, null);
  assert.deepEqual(await ownState(actor), state);
});
