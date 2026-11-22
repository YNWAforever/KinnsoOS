import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {admin, fixture} from './local-fixtures.mjs';
import {enabledPilotPlan} from '../../lib/walks/plans.ts';
import {withShopNotes} from '../../lib/walks/shop-notes.ts';

const ok = async promise => { const r = await promise; assert.equal(r.error,null,JSON.stringify(r.error)); return r.data; };
const env = {KINNSO_ENVIRONMENT:'local', KINNSO_SUPABASE_URL:process.env.SUPABASE_URL, KINNSO_APPROVED_SUPABASE_ORIGIN:process.env.SUPABASE_URL,
  KINNSO_LEGACY_AUTH_ORIGIN:process.env.SUPABASE_URL, KINNSO_SUPABASE_PUBLISHABLE_KEY:process.env.SUPABASE_ANON_KEY, KINNSO_WALK_SHOP_NOTES:'true'};
process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';

for (const locale of ['zh-hk','zh-tw']) test(`${locale} branch links itself to one walk stop and only that stop shows its note`, async () => {
  const f = await fixture();
  let merchant;
  try {
    const owner = await f.actor(), clerk = await f.actor(), other = await f.actor(), visitor = await f.actor();
    merchant = (await ok(admin.from('merchant_profiles').insert({user_id:owner.id, company_name:'Synthetic self link', slug:'self-'+randomUUID(),
      contact_email:'synthetic@example.test'}).select('id').single())).id;
    const branch = randomUUID(), sibling = randomUUID();
    const command = payload => ok(owner.client.rpc('apply_kinnso_merchant_command',{p_merchant_id:merchant,p_request_id:randomUUID(),p_command:payload}));
    for (const [id,name] of [[branch,'Front of house'],[sibling,'Second branch']]) await command({type:'createBranch',id,name});
    await command({type:'setMember',userId:clerk.id,role:'clerk',branchIds:[branch],active:true});
    await command({type:'setMember',userId:other.id,role:'clerk',branchIds:[sibling],active:true});

    const plan = enabledPilotPlan(locale);
    const walk = {...plan, id:'self-link-'+plan.id.replace(/[^a-z0-9-]/gi,'')};
    const [first,second,third] = walk.stops;
    const link = (actorId) => actor => actor.client.rpc('link_kinnso_walk_shop_stop',{p_merchant_id:merchant,p_branch_id:actorId === 'branch' ? branch : sibling,
      p_request_id:randomUUID(),p_walk_id:walk.id,p_stop_id:first.id});
    const linkAs = (actor,targetBranch,stopId=first.id,requestId=randomUUID()) =>
      actor.client.rpc('link_kinnso_walk_shop_stop',{p_merchant_id:merchant,p_branch_id:targetBranch,p_request_id:requestId,p_walk_id:walk.id,p_stop_id:stopId});
    const unlinkAs = (actor,targetBranch,requestId=randomUUID()) =>
      actor.client.rpc('unlink_kinnso_walk_shop_stop',{p_merchant_id:merchant,p_branch_id:targetBranch,p_request_id:requestId});

    assert.equal((await visitor.client.rpc('link_kinnso_walk_shop_stop',{p_merchant_id:merchant,p_branch_id:branch,p_request_id:randomUUID(),
      p_walk_id:walk.id,p_stop_id:first.id})).error?.message,'forbidden');
    assert.equal((await linkAs(clerk,sibling)).error?.message,'forbidden');
    assert.deepEqual(await ok(linkAs(clerk,branch)),{walkId:walk.id,stopId:first.id});
    const requestId = randomUUID();
    assert.deepEqual(await ok(linkAs(clerk,branch,first.id,requestId)),{walkId:walk.id,stopId:first.id});
    assert.deepEqual(await ok(linkAs(clerk,branch,first.id,requestId)),{walkId:walk.id,stopId:first.id});
    assert.equal((await linkAs(clerk,branch,second.id,requestId)).error?.message,'idempotency_conflict');
    assert.equal((await linkAs(other,sibling,first.id)).error?.message,'stop_already_linked');
    assert.deepEqual(await ok(linkAs(other,sibling,second.id)),{walkId:walk.id,stopId:second.id});
    assert.deepEqual(await ok(linkAs(clerk,branch,third.id)),{walkId:walk.id,stopId:third.id});

    const note = {p_merchant_id:merchant,p_branch_id:branch,p_revision:0,p_request_id:randomUUID(),
      p_note:'Counter moves to the side entrance.',p_expires_at:new Date(Date.now()+3600000).toISOString()};
    await ok(clerk.client.rpc('save_kinnso_branch_visitor_note',note));
    const shown = await withShopNotes(walk,env);
    assert.equal(shown.stops[2].shopNote.note,note.p_note);
    assert.equal(shown.stops[0].shopNote,undefined);
    assert.equal(shown.stops[1].shopNote,undefined);

    assert.deepEqual(await ok(unlinkAs(clerk,branch)),{linked:false});
    assert.equal((await withShopNotes(walk,env)).stops.some(stop => stop.shopNote),false);
    const kept = await ok(clerk.client.rpc('get_kinnso_branch_visitor_note',{p_merchant_id:merchant,p_branch_id:branch}));
    assert.equal(kept.note,note.p_note);
    assert.deepEqual(kept.links,[]);

    await ok(admin.from('merchant_profiles').update({status:'paused'}).eq('id',merchant));
    assert.equal((await linkAs(clerk,branch)).error?.message,'forbidden');
    await ok(admin.from('merchant_profiles').update({status:'active',slug:null}).eq('id',merchant));
    assert.equal((await linkAs(clerk,branch)).error?.message,'merchant_not_public');
  } finally { if (merchant) await ok(admin.from('merchant_profiles').delete().eq('id',merchant)); await f.cleanup(); }
});
