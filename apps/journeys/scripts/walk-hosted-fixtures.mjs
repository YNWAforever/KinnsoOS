import { createHash } from 'node:crypto';
import { fixtureSetupSql } from './walk-fixture-setup.mjs';

const roles = ['creator1', 'creator2', 'creator3', 'creator4', 'ops', 'merchant', 'traveller'];
export function hostedFixtures(run) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(run)) throw Error('Invalid rehearsal UUID.');
  const uuid = (label) => {
    const h = createHash('sha256').update(`${run}/${label}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const markets = ['west-kowloon', 'xinyi'];
  const email = (role) => `walk-${run}-${role}@example.test`;
  const articles = Array.from({ length: 5 }, (_, i) => uuid(`article-${i}`));
  const f = {
    run,
    roles,
    markets,
    email,
    articles,
    slugs: articles.map((id) => 'walk-' + id),
    destinations: markets.map((m) => uuid('destination-' + m)),
    branches: markets.map((m) => uuid('branch-' + m)),
    merchant: uuid('merchant'),
  };
  const marker = `raw_app_meta_data->>'walk_rehearsal'='${run}'`;
  const actor = (role) => `(select id from auth.users where ${marker} and email='${email(role)}')`;
  const users = `select id from auth.users where ${marker} and email in (${roles.map((r) => `'${email(r)}'`).join(',')})`;
  const ops = `select id from public.kinnso_ops_members where user_id=${actor('ops')}`;
  const ownedRun = `select id from kinnso_internal.pilot_runs where id='${run}' and data_classification='synthetic' and created_by_ops_member_id in (${ops})`;
  const guides = `select id from public.guides where creator_id in (${users})`;
  const list = (ids) => ids.map((id) => `'${id}'`).join(',');
  const statements = [
    ['kinnso_internal.district_days', `not suspended and reviewer=${actor('ops')}`, 'suspended=true'],
    [
      `kinnso_internal.walk_publications`,
      `status='approved' and guide_id in (${guides}) and decided_by_ops_member_id in (${ops})`,
      `status='revoked', revision=revision+1, updated_at=clock_timestamp()`,
    ],
    ['public.guides', `status='published' and creator_id in (${users})`, "status='draft'"],
    [
      'public.articles',
      `deleted_at is null and id in (${list(articles)}) and slug='walk-'||id::text`,
      'deleted_at=clock_timestamp()',
    ],
    [
      'kinnso_internal.merchant_branches',
      `active and merchant_id='${f.merchant}' and id in (${list(f.branches)})`,
      'active=false',
    ],
    [
      'public.merchant_profiles',
      `status='active' and id='${f.merchant}' and user_id=${actor('merchant')}`,
      "status='paused'",
    ],
    [
      'kinnso_internal.pilot_invites',
      `status='active' and created_by_ops_member_id in (${ops}) and participant_id in (select id from kinnso_internal.pilot_participants where run_id in (${ownedRun}))`,
      "status='revoked'",
    ],
    [
      'kinnso_internal.pilot_runs',
      `id in (${ownedRun}) and status not in ('completed','cancelled')`,
      "status='cancelled', revision=revision+1, updated_at=clock_timestamp()",
    ],
    ['public.kinnso_ops_members', `status='active' and user_id=${actor('ops')}`, "status='paused'"],
    ['public.creators', `status='active' and id in (${users})`, "status='suspended'"],
    [
      'auth.users',
      `id in (${users}) and coalesce(banned_until,'-infinity') < now()+interval '99 years'`,
      "banned_until=now()+interval '100 years'",
    ],
  ];
  const sessions = `delete from auth.sessions where user_id in (${users}); delete from public.destinations where id in (${list(f.destinations)}) and slug in ('west-kowloon','xinyi');`;
  const residue = [
    ...statements.map(([table, where]) => `exists(select 1 from ${table} where ${where})`),
    `exists(select 1 from auth.sessions where user_id in (${users}))`,
  ].join(' or ');
  return {
    ...f,
    setupSql: fixtureSetupSql({ ...f, actor }),
    retirementSql: `begin; ${statements.map(([table, where, set]) => `update ${table} set ${set} where ${where};`).join('\n')} ${sessions} do $$ begin if ${residue} then raise exception 'Rehearsal fixtures still active'; end if; end $$; commit;`,
    evidenceSql: `select r.status,r.candidate_release_sha,r.environment_origin,(select count(*)::int from kinnso_internal.pilot_walk_decisions d where d.run_id=r.id) as decisions from kinnso_internal.pilot_runs r where r.id in (${ownedRun})`,
  };
}
