import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { verifyTestTarget } from './verify-test-target.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const root = path.resolve(app, '../..');
process.loadEnvFile(path.join(root, 'apps/web/.env.test'));
const target = verifyTestTarget();
const sql = statement => execFileSync('docker', ['exec', '-i', target.identity.dbId, 'psql', '-XAtq', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input: statement, encoding: 'utf8' }).trim().replace(/\r\n/g, '\n');
const migrations = path.join(root, 'supabase/migrations');
const names = readdirSync(migrations).filter(name => /^\d+_.*\.sql$/.test(name)).sort();
const versions = names.map(name => name.split('_')[0]);
if (sql('select version from supabase_migrations.schema_migrations order by version') !== versions.join('\n')) throw Error('Apply the candidate migrations to the verified local integration stack first');
const run = randomUUID();
const dir = path.join(root, '.local-private/walk-rehearsals', run);
mkdirSync(dir, { recursive: true });
const admin = createClient(target.apiOrigin, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const roles = ['creator1', 'creator2', 'creator3', 'creator4', 'ops', 'merchant', 'traveller'];
const email = role => `walk-${run}-${role}@example.test`;
const password = 'Walk-local!' + randomUUID();
const markets = ['west-kowloon', 'xinyi'];
const destinations = markets.map(() => randomUUID());
const articles = Array.from({ length: 5 }, () => randomUUID());
const merchant = randomUUID(), branches = markets.map(() => randomUUID());
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const hash = input => createHash('sha256').update(input).digest('hex');
const evidence = { run, head: git('rev-parse', 'HEAD'), project: target.projectRef, migrationHead: versions.at(-1), migrationDigest: hash(names.map(name => name + ':' + hash(readFileSync(path.join(migrations, name)))).join('\n')), startedAt: new Date().toISOString(), status: 'running', browser: 'pending', cleanup: 'pending', reporting: 'pending' };
const sources = git('ls-files', '-co', '--exclude-standard', '-z', '--', 'apps', 'packages', 'scripts', 'supabase', 'pnpm-lock.yaml', 'package.json', ':(exclude)**/next-env.d.ts').split('\0').filter(Boolean).sort();
const sourceHash = createHash('sha256');
for (const file of sources) sourceHash.update(file + '\0' + (existsSync(path.join(root, file)) ? hash(readFileSync(path.join(root, file))) : 'deleted') + '\n');
evidence.sourceDigest = sourceHash.digest('hex');
const save = () => writeFileSync(path.join(dir, 'result.json'), JSON.stringify(evidence, null, 2));
const slugs = articles.map(id => 'walk-' + id);
const journeysOrigin = 'http://127.0.0.1:3495';
const env = {
  ...process.env,
  WALK_REHEARSAL_RUN: run,
  WALK_CANDIDATE: evidence.sourceDigest,
  WALK_REHEARSAL_PASSWORD: password,
  WALK_REHEARSAL_DIR: dir,
  WALK_BRANCHES: branches.join(','),
  WALK_ARTICLES: slugs.join(','),
  KINNSO_ENVIRONMENT: 'local',
  KINNSO_SUPABASE_URL: target.apiOrigin,
  KINNSO_LEGACY_AUTH_ORIGIN: target.apiOrigin,
  KINNSO_APPROVED_SUPABASE_ORIGIN: target.apiOrigin,
  KINNSO_SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_ANON_KEY,
  KINNSO_SUPABASE_SECRET_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  NEXT_PUBLIC_SUPABASE_URL: target.apiOrigin,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
  KINNSO_SITE_URL: journeysOrigin,
  KINNSO_JOURNEYS_ORIGIN: journeysOrigin,
  KINNSO_APPROVED_JOURNEYS_ORIGIN: journeysOrigin,
  KINNSO_ENABLED_CAPABILITIES: 'creator,merchant,ops,pilot,trips,bookmarks',
  KINNSO_SYNTHETIC_RUN: 'true',
  KINNSO_WALK_SHOP_NOTES: 'true',
  KINNSO_DESTINATION_WALKS: 'true',
  KINNSO_ARTICLE_PILOT_MARKETS: 'HK,TW',
  KINNSO_WALK_NETWORK_DEMO: 'false',
  NEXT_TELEMETRY_DISABLED: '1',
  VERCEL: '1',
};
const list = values => values.map(value => "'" + value + "'").join(',');
const actor = role => `(select id from auth.users where email='${email(role)}')`;
const userIds = [];
// Record the planned IDs before provisioning so a stopped engine cannot lose ownership evidence.
const ownership = { project: target.projectRef, dbId: target.identity.dbId, run, emails: roles.map(email), userIds, destinations, articles, merchant, branches };
const saveOwnership = () => writeFileSync(path.join(dir, 'ownership.json'), JSON.stringify(ownership, null, 2));
saveOwnership();
function cleanup() {
  if (verifyTestTarget().identity.dbId !== target.identity.dbId) throw Error('Database identity changed during rehearsal');
  const users = userIds.length ? list(userIds) : 'null';
  const memberIds = sql(`select id from public.kinnso_ops_members where user_id in (${users})`).split(/\r?\n/).filter(Boolean);
  const members = memberIds.length ? list(memberIds) : 'null';
  const guideIds = sql(`select id from public.guides where creator_id in (${users})`).split(/\r?\n/).filter(Boolean);
  const guides = guideIds.length ? list(guideIds) : 'null';
  const ownedRun = `run_id in (select id from kinnso_internal.pilot_runs where id='${run}' and created_by_ops_member_id in (${members}))`;
  const deletes = [
    ['kinnso_internal.pilot_invites', `participant_id in (select id from kinnso_internal.pilot_participants where ${ownedRun})`],
    ...['pilot_walk_decisions','pilot_walk_bindings','pilot_walk_assignments','pilot_participant_audit','pilot_evidence','pilot_checks','pilot_collaborations','pilot_content_intakes','pilot_participants'].map(t=>['kinnso_internal.'+t,ownedRun]),
    ['kinnso_internal.pilot_runs', `id='${run}' and created_by_ops_member_id in (${members})`],
    ['kinnso_internal.walk_publications', `decided_by_ops_member_id in (${members})`],
    ...['walk_publication_requests','creator_requests','workspace_requests','requests'].map(t => ['kinnso_internal.' + t, `actor_id in (${users})`]),
    ['public.ops_audit_log', `actor_ops_member_id in (${members})`],
    ['kinnso_internal.merchant_audit', `merchant_id='${merchant}'`],
    ['kinnso_internal.walk_shop_stops', `branch_id in (${list(branches)})`],
    ['public.guides', `id in (${guides})`],
    ['public.merchant_profiles', `id='${merchant}'`],
    ['public.kinnso_ops_members', `user_id in (${users})`],
    ['public.articles', `id in (${list(articles)})`],
    ['auth.users', `id in (${users})`],
    ['public.destinations', `id in (${list(destinations)})`],
  ];
  const cascades = [
    ...['guide_drafts','walk_intents'].map(t => [`kinnso_internal.${t}`, `guide_id in (${guides})`]),
    ['public.guide_versions', `guide_id in (${guides})`],
    ['kinnso_internal.walk_publications', `guide_id in (${guides})`],
    ['kinnso_internal.merchant_branches', `id in (${list(branches)})`],
    ['kinnso_internal.branch_visitor_notes', `branch_id in (${list(branches)})`],
    ['auth.sessions', `user_id in (${users})`],
    ['public.creators', `id in (${users})`],
    ['public.article_translations', `article_id in (${list(articles)})`],
  ];
  const statement = deletes.map(([table, where]) => `delete from ${table} where ${where};`).join('\n');
  const residue = [...deletes, ...cascades].map(([table, where]) => `(select count(*) from ${table} where ${where})`).join('+');
  if (sql(`begin; ${statement} select ${residue}; commit;`) !== '0') throw Error('Owned fixture residue detected');
}
save();
try {
  execFileSync(process.execPath, [path.join(app, 'node_modules/next/dist/bin/next'), 'build', '--webpack'], { cwd: app, env, stdio: 'inherit' });
  for (const role of roles) {
    const result = await admin.auth.admin.createUser({ email: email(role), password, email_confirm: true });
    if (result.error) throw Error(`Fixture user ${role}: ${result.error.message}`);
    userIds.push(result.data.user.id);
    saveOwnership();
  }
  sql(`begin;
    ${roles.slice(0,4).map(role => `update public.creators set status='active',display_name='Walk ${role}',handle='${role}-${run}',public_profile='{}' where id=${actor(role)};`).join('\n')}
    insert into public.kinnso_ops_members(user_id,display_name,status,role) values (${actor('ops')},'Walk Operations','active','admin');
    insert into public.merchant_profiles(id,user_id,slug,company_name,contact_email,status) values ('${merchant}',${actor('merchant')},'walk-${run}','Walk merchant','${email('merchant')}','active');
    ${markets.map((market,i) => `insert into public.destinations(id,slug,name,status,published_at) values ('${destinations[i]}','${market}','${i ? 'Xinyi' : 'West Kowloon'}','published',now()) on conflict(slug) do nothing;
    insert into public.guides(creator_id,creator_name,creator_handle,slug,title,summary,city,status,published_at) values (${actor('creator1')},'Walk creator1','creator1-${run}','inventory-${market}-${run}','Destination inventory','Local catalogue prerequisite','${i ? 'Xinyi' : 'West Kowloon'}','published',now());
    insert into kinnso_internal.merchant_branches(id,merchant_id,name,active) values ('${branches[i]}','${merchant}','Branch ${market}',true);`).join('\n')}
    ${articles.map((id,i) => `insert into public.articles(id,legacy_post_id,slug,url,category,published_at) values ('${id}',-${parseInt(id.slice(0,8)+id.slice(9,13),16)},'${slugs[i]}','${slugs[i]}','destination',now());
    insert into public.article_translations(article_id,locale,title,content,summary,validated_at) values ('${id}','${i===2||i===3?'zh-tw':'zh-hk'}','Editorial ${slugs[i]}','[]','Local walk rehearsal',now());`).join('\n')}
    commit;`);
  evidence.browser = 'running';
  save();
  execFileSync(process.execPath, [path.join(app,'node_modules/@playwright/test/cli.js'), 'test','--config','playwright.walk-rehearsal.config.ts'], { cwd: app, env, stdio: 'inherit' });
  evidence.browser = JSON.parse(readFileSync(path.join(dir, 'browser.json'), 'utf8'));
} catch (error) {
  evidence.status = 'failed';
  evidence.browser = evidence.browser === 'running' ? 'failed' : 'skipped';
  throw error;
} finally {
  try {
    cleanup();
    evidence.cleanup = 'passed';
  } catch (error) {
    evidence.cleanup = 'failed';
    evidence.status = 'failed';
    throw error;
  } finally {
    if (evidence.status === 'failed') {
      evidence.reporting = 'skipped';
      evidence.finishedAt = new Date().toISOString();
    }
    save();
    console.log('Walk rehearsal evidence:', dir);
  }
}
try {
  execFileSync(process.execPath, ['--test', '--test-concurrency=1', 'tests/integration/pilot-two-market-rehearsal.test.mjs', 'tests/integration/pilot-publication-attribution.test.mjs', 'tests/integration/pilot-cohort-report.test.mjs'], { cwd: app, env, stdio: 'inherit' });
  evidence.reporting = JSON.parse(readFileSync(path.join(dir, 'reporting.json'), 'utf8'));
  evidence.status = 'passed';
} catch (error) {
  evidence.reporting = 'failed';
  evidence.status = 'failed';
  throw error;
} finally {
  evidence.finishedAt = new Date().toISOString();
  save();
}
