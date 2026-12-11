#!/usr/bin/env node
// Seeds a synthetic pilot: two destinations, two creators with published three-stop walks,
// an operations reviewer, and one approved publication per market. Local database only.
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {createClient} from '@supabase/supabase-js';
import {sharedProject} from './walk-hosted-target.mjs';
import {resolveTarget} from './apply-walk-migrations.mjs';
import {enabledPilotPlans, reviewedPlans} from '../lib/walks/plans.ts';
import {readPilotWalk, readWalkForDestination} from '../lib/walks/published-walk.ts';

const pilotEmail = plan => `pilot-walk-${plan.id.replace(/[^a-z0-9]/gi, '').slice(0, 24)}@synthetic.kinnso.test`;
export const markets = reviewedPlans().map(plan => ({locale: plan.locale, destinationSlug: plan.destinationSlug,
  walkId: plan.id, email: pilotEmail(plan)}));
export const reviewerEmail = 'pilot-reviewer@synthetic.kinnso.test';
const destinationNameFor = plan => `${plan.destinationName}（合成示範）`;

/** A stable UUID per market keeps re-runs on the same guide row. */
export function deterministicUuid(seed) {
  const hex = [...seed].reduce((value, char) => (value * 33 + char.charCodeAt(0)) % 0xffffffff, 7).toString(16).padStart(8, '0');
  const body = `${hex}9${hex.slice(0, 3)}`;
  return `${hex.slice(0, 8)}-${body.slice(0, 4)}-4${body.slice(4, 7)}-8${body.slice(7, 10)}-${(body + hex).slice(0, 12)}`;
}
export const guideIds = Object.fromEntries(markets.map(market => [market.walkId, deterministicUuid(market.walkId)]));

/** A stable, route-unique creator handle; two routes in one market must not collide. */
export function creatorHandle(plan) {
  return `synthetic-${plan.id.replace(/[^a-z0-9-]/gi, '').slice(0, 20)}`;
}

export function seedPlan() {
  process.env.KINNSO_ARTICLE_PILOT_MARKETS ??= 'HK,TW,SG';
  process.env.KINNSO_WALK_NETWORK_DEMO ??= 'true';
  return enabledPilotPlans().map(plan => {
    const market = markets.find(candidate => candidate.walkId === plan.id);
    if (!market) throw new Error(`NO_PILOT_MARKET: ${plan.id}`);
    return {market, plan, guideId: guideIds[plan.id], destinationName: destinationNameFor(plan)};
  });
}

/** The isolated cloud pilot, allowed only for the one project declared in the env file. */
export function pilotSeedTarget(env = process.env) {
  if (env.KINNSO_PILOT_SEED !== 'true' || env.KINNSO_PILOT_ALLOW_REMOTE !== 'true') return null;
  const ref = env.KINNSO_PILOT_PROJECT_REF ?? '';
  if (ref === sharedProject || env.KINNSO_PILOT_ALLOW_SHARED === 'true') throw Error('BLOCKED: the isolated seed command cannot target shared production');
  if (!/^[a-z]{20}$/.test(ref)) throw new Error('BLOCKED: pilot seeding needs KINNSO_PILOT_PROJECT_REF');
  const url = env.SUPABASE_URL;
  if (!url || new URL(url).protocol !== 'https:' || new URL(url).hostname !== `${ref}.supabase.co`) {
    throw new Error('BLOCKED: pilot seeding only targets its declared project');
  }
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = env.SUPABASE_ANON_KEY;
  if (!serviceKey || !anonKey) throw new Error('BLOCKED: pilot seed needs SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY');
  return {url, serviceKey, anonKey, pilot: true};
}

/** Refuses anything but a local isolated container or the declared pilot project. */
export function resolveSeedEnv(env = process.env) {
  const pilot = pilotSeedTarget(env);
  if (pilot) return pilot;
  resolveTarget(env);
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const anonKey = env.SUPABASE_ANON_KEY;
  if (!url || !serviceKey || !anonKey) throw new Error('BLOCKED: seed needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY');
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('BLOCKED: seed target is not local');
  return {url, serviceKey, anonKey, pilot: false};
}

export function readEnvFor(url, anonKey) {
  return {KINNSO_ENVIRONMENT: 'local', KINNSO_SUPABASE_URL: url, KINNSO_APPROVED_SUPABASE_ORIGIN: url,
    KINNSO_LEGACY_AUTH_ORIGIN: url, KINNSO_SUPABASE_PUBLISHABLE_KEY: anonKey};
}

export function guidePayload(plan, city = 'Synthetic pilot') {
  return {title: plan.title, city, summary: 'Synthetic pilot route for local verification',
    content: {days: [{offset: 0, title: 'Walk', stops: plan.stops.map(stop => ({
      title: stop.name, description: stop.detail, placeId: null, startMinuteOfDay: null, durationMinutes: null,
    }))}]}};
}

const ok = result => {
  if (result.error) throw new Error(`${result.error.message}${result.error.details ? `: ${result.error.details}` : ''}`);
  return result.data;
};
const newPassword = () => `Pilot!${randomUUID()}`;

async function userByEmail(admin, email) {
  for (let page = 1; page <= 50; page++) {
    const listed = ok(await admin.auth.admin.listUsers({page, perPage: 200}));
    const found = listed.users.find(user => user.email?.toLowerCase() === email.toLowerCase());
    if (found) return found.id;
    if (listed.users.length < 200) return null;
  }
  return null;
}

async function ensureUser(admin, email, password) {
  const existing = await userByEmail(admin, email);
  if (existing) {
    ok(await admin.auth.admin.updateUserById(existing, {password}));
    return existing;
  }
  return ok(await admin.auth.admin.createUser({email, password, email_confirm: true})).user.id;
}

async function signed(url, anonKey, email, password) {
  const client = createClient(url, anonKey, {auth: {persistSession: false}});
  ok(await client.auth.signInWithPassword({email, password}));
  return client;
}

export async function seed(env = process.env) {
  const target = resolveSeedEnv(env);
  const admin = createClient(target.url, target.serviceKey, {auth: {persistSession: false}});
  const created = [];
  const reviewerPassword = newPassword();
  const reviewerId = await ensureUser(admin, reviewerEmail, reviewerPassword);
  ok(await admin.from('kinnso_ops_members').upsert({user_id: reviewerId, display_name: 'Synthetic pilot reviewer', role: 'admin'}, {onConflict: 'user_id'}));
  const ops = await signed(target.url, target.anonKey, reviewerEmail, reviewerPassword);
  for (const {market, plan, guideId, destinationName} of seedPlan()) {
    ok(await admin.from('destinations').upsert({slug: market.destinationSlug, name: destinationName, match_terms: [destinationName],
      status: 'published', published_at: new Date().toISOString(), sort_order: -100}, {onConflict: 'slug'}));
    await admin.from('guide_versions').delete().eq('guide_id', guideId);
    await admin.from('guides').delete().eq('id', guideId);
    const creatorPassword = newPassword();
    const creatorId = await ensureUser(admin, market.email, creatorPassword);
    ok(await admin.from('creators').upsert({id: creatorId, status: 'active', display_name: `Synthetic ${market.locale} walker`,
      handle: creatorHandle(plan), public_profile: {languages: [market.locale]}}, {onConflict: 'id'}));
    const client = await signed(target.url, target.anonKey, market.email, creatorPassword);
    const draft = ok(await client.rpc('save_kinnso_guide_draft', {p_draft_id: guideId, p_expected_revision: 0,
      p_request_id: randomUUID(), p_payload: guidePayload(plan, destinationName)}));
    const published = ok(await client.rpc('publish_kinnso_guide_draft', {p_draft_id: guideId,
      p_expected_revision: draft.revision, p_request_id: randomUUID()}));
    const approved = ok(await ops.rpc('admin_apply_kinnso_walk_command', {p_request_id: randomUUID(),
      p_command: {type: 'approve', walkId: plan.id, destinationSlug: market.destinationSlug, locale: market.locale,
        guideId, guideVersion: published.snapshot.version, reason: 'Synthetic pilot seed'}}));
    created.push(`${market.locale} destination=${market.destinationSlug} guide=${guideId} version=${published.snapshot.version} status=${approved.status}`);
  }
  for (const line of created) console.log(line);
  return created;
}

export async function cleanup(env = process.env) {
  const target = resolveSeedEnv(env);
  const admin = createClient(target.url, target.serviceKey, {auth: {persistSession: false}});
  const anonymous = createClient(target.url, target.anonKey, {auth: {persistSession: false}});
  const reviewerId = await userByEmail(admin, reviewerEmail);
  if (reviewerId) {
    const reviewerPassword = newPassword();
    ok(await admin.auth.admin.updateUserById(reviewerId, {password: reviewerPassword}));
    const ops = await signed(target.url, target.anonKey, reviewerEmail, reviewerPassword);
    for (const {plan} of seedPlan()) {
      const publication = await anonymous.rpc('get_kinnso_walk_publication', {p_walk_id: plan.id});
      if (!publication.error && publication.data) {
        ok(await ops.rpc('admin_apply_kinnso_walk_command', {p_request_id: randomUUID(),
          p_command: {type: 'revoke', walkId: plan.id, reason: 'Synthetic pilot cleanup'}}));
      }
    }
  }
  if (!target.pilot) {
    const {container} = resolveTarget(env);
    const walkIds = seedPlan().map(({plan}) => `'${plan.id.replace(/'/g, "''")}'`).join(',');
    execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres',
      '-c', `delete from kinnso_internal.walk_publications where walk_id in (${walkIds})`], {stdio: 'pipe'});
  }
  // The append-only operations audit log references the reviewer membership, so cleanup keeps
  // the synthetic accounts and audit trail while removing every route, guide and destination.
  for (const {market, guideId} of seedPlan()) {
    ok(await admin.from('guide_versions').delete().eq('guide_id', guideId));
    ok(await admin.from('guides').delete().eq('id', guideId));
    const creatorId = await userByEmail(admin, market.email);
    if (creatorId) {
      ok(await admin.from('creators').delete().eq('id', creatorId));
      if (!target.pilot) ok(await admin.auth.admin.deleteUser(creatorId));
    }
    ok(await admin.from('destinations').delete().eq('slug', market.destinationSlug));
  }
  console.log(target.pilot
    ? 'cleaned synthetic pilot content; the isolated project keeps its synthetic accounts and audit trail'
    : 'cleaned synthetic pilot content; the synthetic reviewer and its audit trail remain');
}

export async function verify(env = process.env) {
  const target = resolveSeedEnv(env);
  const anonymous = createClient(target.url, target.anonKey, {auth: {persistSession: false}});
  let healthy = true;
  for (const {plan, market} of seedPlan()) {
    const publication = await anonymous.rpc('get_kinnso_walk_publication', {p_walk_id: plan.id});
    const walk = await readPilotWalk(plan, readEnvFor(target.url, target.anonKey));
    const destination = await readWalkForDestination(market.destinationSlug, plan, readEnvFor(target.url, target.anonKey));
    const approved = !publication.error && publication.data ? 'approved' : 'none';
    console.log(`${market.locale}\tpublication=${approved}\twalk=${walk.state}/${walk.source ?? '-'}\tdestination=${destination.status}`);
    if (approved !== 'approved' || walk.source !== 'approved' || destination.status !== 'ready') healthy = false;
  }
  return healthy;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2] ?? 'seed';
  const commands = {seed, cleanup, verify};
  if (!commands[command]) {
    console.error('usage: seed-walk-pilot.mjs <seed|cleanup|verify>');
    process.exitCode = 2;
  } else {
    commands[command](process.env)
      .then(result => { if (command === 'verify' && !result) process.exitCode = 1; })
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
