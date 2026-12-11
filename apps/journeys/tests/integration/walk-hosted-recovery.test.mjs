import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';
import { hostedFixtures } from '../../scripts/walk-hosted-fixtures.mjs';

// Each case uses the production retirement statements twice inside one outer rollback.
const withinTransaction = (sql) => sql.replace(/^begin;\s*/, '').replace(/commit;$/, '');
for (const stage of ['partial-auth', 'draft', 'completed'])
  test(`retirement after ${stage} is repeatable and keeps unrelated identities`, () => {
    const { identity } = verifyTestTarget();
    const f = hostedFixtures(randomUUID());
    const actors = stage === 'partial-auth' ? ['creator1'] : f.roles;
    const unrelated = randomUUID();
    const users = actors.map(
      (role) => `(gen_random_uuid(),'${f.email(role)}',now(),'{"walk_rehearsal":"${f.run}"}','{}')`,
    );
    // A user with a planned address but without the server-owned marker must survive partial setup.
    users.push(
      `('${unrelated}','${stage === 'partial-auth' ? f.email('ops') : unrelated + '@example.test'}',now(),'{}','{}')`,
    );
    const setup =
      stage === 'partial-auth'
        ? ''
        : `${withinTransaction(f.setupSql)}
    insert into kinnso_internal.pilot_runs(id,name,status,data_classification,candidate_release_sha,environment_origin,created_by_ops_member_id,run_type)
    select '${f.run}','Recovery test','${stage}','synthetic','release','https://walk.example',m.id,'walk' from public.kinnso_ops_members m join auth.users u on m.user_id=u.id where u.email='${f.email('ops')}';`;
    const decisions =
      stage !== 'completed'
        ? ''
        : `insert into kinnso_internal.pilot_walk_decisions(run_id,market,decision,reason,snapshot) values ('${f.run}','west-kowloon','revise','Recovery test','{}'),('${f.run}','xinyi','continue','Recovery test','{}');`;
    const result = execFileSync(
      'docker',
      ['exec', '-i', identity.dbId, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres'],
      {
        encoding: 'utf8',
        input: `begin;
    insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data) values ${users.join(',')};
    ${setup} ${decisions} ${withinTransaction(f.retirementSql)} ${withinTransaction(f.retirementSql)}
    select json_build_object('unrelatedActive',exists(select 1 from auth.users where id='${unrelated}' and banned_until is null),'banned',(select count(*) from auth.users where raw_app_meta_data->>'walk_rehearsal'='${f.run}' and banned_until>now()),'evidence',(select row_to_json(r) from (${f.evidenceSql}) r)); rollback;`,
      },
    );
    const actual = JSON.parse(result.trim());
    assert.equal(actual.unrelatedActive, true);
    assert.equal(actual.banned, actors.length);
    assert.equal(
      actual.evidence?.status,
      stage === 'partial-auth' ? undefined : stage === 'draft' ? 'cancelled' : 'completed',
    );
    if (stage === 'completed') assert.equal(actual.evidence.decisions, 2);
  });
