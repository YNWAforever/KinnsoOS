import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

// Creators state a destination, Operations approves without a registry walk id, and the
// authored walks are listed publicly only while they resolve. Rollback-only.
test('creator intent, derived authored walk ids, public listing and Studio payload agree', () => {
  const { dbContainer } = verifyTestTarget();
  const migration = name => readFileSync(new URL(`../../../../supabase/migrations/${name}`, import.meta.url), 'utf8');
  const notes = migration('20261122082220_kinnso_walk_branch_notes.sql');
  const publications = migration('20261122100039_kinnso_walk_publications.sql');
  const events = migration('20261122101428_kinnso_walk_events.sql');
  const intents = migration('20261126090000_kinnso_creator_walk_intents.sql');
  const listing = migration('20261126091000_kinnso_public_walk_listing.sql');
  const articles = migration('20261126092000_kinnso_article_walk_links.sql');
  const sql = String.raw`begin;
select to_regclass('kinnso_internal.walk_shop_stops') is null as needs_notes \gset
\if :needs_notes
${notes}
\endif
select to_regclass('kinnso_internal.walk_publications') is null as needs_publications \gset
\if :needs_publications
${publications}
\endif
select not exists(
  select 1 from information_schema.columns
  where table_schema = 'kinnso_internal' and table_name = 'pilot_events' and column_name = 'walk_id'
) as needs_events \gset
\if :needs_events
${events}
\endif
select to_regclass('kinnso_internal.walk_intents') is null as needs_intents \gset
\if :needs_intents
${intents}
\endif
select to_regprocedure('public.list_kinnso_public_walks(text,text)') is null as needs_listing \gset
\if :needs_listing
${listing}
\endif
select to_regprocedure('public.get_kinnso_article_walk(text)') is null as needs_articles \gset
\if :needs_articles
${articles}
\endif
do $$
declare
  creator_a uuid := gen_random_uuid(); creator_b uuid := gen_random_uuid(); ops_user uuid := gen_random_uuid();
  ops_member uuid := gen_random_uuid(); guide_a uuid := gen_random_uuid(); guide_b uuid := gen_random_uuid();
  dest text := 'creator-dest-' || substr(creator_a::text, 1, 8);
  hidden text := 'creator-draft-' || substr(creator_a::text, 1, 8);
  walk_a text; walk_b text; result jsonb; rows jsonb; candidate jsonb; approved jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values
    (creator_a, creator_a || '@authored.test', now(), '{}', '{}'),
    (creator_b, creator_b || '@authored.test', now(), '{}', '{}'),
    (ops_user, ops_user || '@authored.test', now(), '{}', '{}');
  insert into auth.sessions(id, user_id, created_at, updated_at) values
    (creator_a, creator_a, now(), now()), (creator_b, creator_b, now(), now()), (ops_user, ops_user, now(), now());
  update public.creators set status = 'active', display_name = 'Authored A', handle = 'authored-a-' || creator_a,
    public_profile = '{}' where id = creator_a;
  update public.creators set status = 'active', display_name = 'Authored B', handle = 'authored-b-' || creator_b,
    public_profile = '{}' where id = creator_b;
  insert into public.kinnso_ops_members(id, user_id, display_name, status, role)
    values (ops_member, ops_user, 'Authored ops', 'active', 'admin');
  insert into public.destinations(slug, name, status, published_at) values
    (dest, 'Authored destination', 'published', now()),
    (hidden, 'Unpublished destination', 'draft', now());
  insert into public.guides(id, creator_id, creator_handle, creator_name, slug, title, summary, city, status, published_at) values
    (guide_a, creator_a, 'authored-a-' || creator_a, 'Authored A', 'authored-a-' || creator_a, 'Guide A', 'Fixture', 'Hong Kong', 'published', now()),
    (guide_b, creator_b, 'authored-b-' || creator_b, 'Authored B', 'authored-b-' || creator_b, 'Guide B', 'Fixture', 'Hong Kong', 'published', now());
  insert into public.guide_versions(guide_id, version, content) values
    (guide_a, 1, '{"days":[{"stops":[]}]}'::jsonb),
    (guide_b, 1, '{"days":[{"stops":[]}]}'::jsonb);

  walk_a := 'creator-' || substr(replace(guide_a::text, '-', ''), 1, 12);
  walk_b := 'creator-' || substr(replace(guide_b::text, '-', ''), 1, 12);
  if kinnso_internal.authored_walk_id(guide_a) is distinct from walk_a then raise exception 'derived id changed'; end if;

  -- Creator A states a destination; only its publisher may do so, and only for published rows.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_a, 'role', 'authenticated', 'session_id', creator_a)::text, true);
  set local role authenticated;
  result := public.save_kinnso_walk_intent(guide_a, dest);
  reset role;
  if result->>'destinationSlug' is distinct from dest then raise exception 'intent not stored: %', result; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_a, 'role', 'authenticated', 'session_id', creator_a)::text, true);
  set local role authenticated;
  result := public.get_kinnso_walk_intent(guide_a);
  reset role;
  if result->>'destinationSlug' is distinct from dest then raise exception 'intent not readable'; end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_b, 'role', 'authenticated', 'session_id', creator_b)::text, true);
  set local role authenticated;
  begin
    perform public.save_kinnso_walk_intent(guide_a, dest);
    raise exception 'another creator changed the intent';
  exception when others then
    if sqlerrm <> 'forbidden' then raise; end if;
  end;
  reset role;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_a, 'role', 'authenticated', 'session_id', creator_a)::text, true);
  set local role authenticated;
  begin
    perform public.save_kinnso_walk_intent(guide_a, hidden);
    raise exception 'intent accepted an unpublished destination';
  exception when others then
    if sqlerrm <> 'invalid_walk_intent' then raise; end if;
  end;
  reset role;

  -- Operations sees the requested destination and the identity an approval would create.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  rows := public.get_kinnso_ops_walks();
  select value into candidate from jsonb_array_elements(rows->'candidates') value where value->>'guideId' = guide_a::text;
  if candidate->>'destinationSlug' is distinct from dest or candidate->>'suggestedWalkId' is distinct from walk_a then
    raise exception 'ops candidate missing authored walk details: %', candidate;
  end if;

  -- Approving without a walk id derives the authored identity for each guide.
  approved := public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'approve', 'destinationSlug', dest, 'locale', 'zh-hk', 'guideId', guide_a, 'guideVersion', 1, 'reason', 'Ops review'));
  if approved->>'walkId' is distinct from walk_a then raise exception 'creator A approval id wrong: %', approved; end if;
  approved := public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'approve', 'destinationSlug', dest, 'locale', 'zh-hk', 'guideId', guide_b, 'guideVersion', 1, 'reason', 'Ops review'));
  if approved->>'walkId' is distinct from walk_b then raise exception 'creator B approval id wrong: %', approved; end if;
  reset role;

  if public.get_kinnso_walk_publication(walk_a)->>'guideId' is distinct from guide_a::text
    or public.get_kinnso_walk_publication(walk_b)->>'guideId' is distinct from guide_b::text then
    raise exception 'authored approvals do not resolve to their guides';
  end if;

  -- Both authored walks are listed for the destination and language only.
  result := public.list_kinnso_public_walks('zh-hk', dest);
  if jsonb_array_length(result) <> 2 then raise exception 'destination listing wrong: %', result; end if;
  if not (result @> jsonb_build_array(jsonb_build_object('walkId', walk_a))) or not (result @> jsonb_build_array(jsonb_build_object('walkId', walk_b))) then
    raise exception 'destination listing misses an authored walk: %', result;
  end if;
  if jsonb_array_length(public.list_kinnso_public_walks('zh-tw', dest)) <> 0
    or jsonb_array_length(public.list_kinnso_public_walks('zh-hk', 'another-destination')) <> 0 then
    raise exception 'listing ignored its filters';
  end if;

  -- Studio receives the guide title and destination state.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_a, 'role', 'authenticated', 'session_id', creator_a)::text, true);
  set local role authenticated;
  rows := public.get_kinnso_creator_walks();
  reset role;
  if rows#>>'{walks,0,walkId}' is distinct from walk_a or rows#>>'{walks,0,guideTitle}' is distinct from 'Guide A'
    or rows#>>'{walks,0,destinationPublished}' is distinct from 'true' then
    raise exception 'studio payload missing authored fields: %', rows->'walks';
  end if;

  -- An unpublished destination removes authored walks from the listing without touching rows.
  update public.destinations set status = 'draft' where slug = dest;
  if jsonb_array_length(public.list_kinnso_public_walks('zh-hk', dest)) <> 0 then
    raise exception 'listing kept an unpublished destination';
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', creator_a, 'role', 'authenticated', 'session_id', creator_a)::text, true);
  set local role authenticated;
  rows := public.get_kinnso_creator_walks();
  reset role;
  if rows#>>'{walks,0,destinationPublished}' is distinct from 'false' then
    raise exception 'studio did not report the unpublished destination';
  end if;
  update public.destinations set status = 'published' where slug = dest;

  -- Revoking one authored walk removes only that walk.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  perform public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'revoke', 'walkId', walk_a, 'reason', 'Operations revoke'));
  reset role;
  if public.get_kinnso_walk_publication(walk_a) is not null then raise exception 'revoked authored walk still resolves'; end if;
  result := public.list_kinnso_public_walks('zh-hk', dest);
  if jsonb_array_length(result) <> 1 or result#>>'{0,walkId}' is distinct from walk_b then
    raise exception 'revoke changed the other authored walk: %', result;
  end if;

  -- Article links resolve only the approved walk; reassigning the article retires the earlier approval.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  begin
    perform public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
      'type', 'approve', 'destinationSlug', dest, 'locale', 'zh-hk', 'guideId', guide_b, 'guideVersion', 1,
      'reason', 'Article link', 'articleSlug', 'Bad Slug'));
    raise exception 'an invalid article slug was accepted';
  exception when others then
    if sqlerrm <> 'invalid_command' then raise; end if;
  end;
  perform public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'approve', 'destinationSlug', dest, 'locale', 'zh-hk', 'guideId', guide_b, 'guideVersion', 1,
    'reason', 'Article link', 'articleSlug', 'creator-article-demo'));
  reset role;
  if public.get_kinnso_article_walk('creator-article-demo')->>'walkId' is distinct from walk_b then
    raise exception 'article link did not resolve its approved walk';
  end if;
  if public.get_kinnso_article_walk('unknown-article') is not null then
    raise exception 'an unmapped article resolved a walk';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  perform public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'approve', 'destinationSlug', dest, 'locale', 'zh-hk', 'guideId', guide_a, 'guideVersion', 1,
    'reason', 'Article moved', 'articleSlug', 'creator-article-demo'));
  reset role;
  if public.get_kinnso_walk_publication(walk_b) is not null then raise exception 'article reassignment kept the old approval'; end if;
  if public.get_kinnso_article_walk('creator-article-demo')->>'walkId' is distinct from walk_a then
    raise exception 'article reassignment did not move the link';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ops_user, 'role', 'authenticated', 'session_id', ops_user)::text, true);
  set local role authenticated;
  perform public.admin_apply_kinnso_walk_command(gen_random_uuid(), jsonb_build_object(
    'type', 'revoke', 'walkId', walk_a, 'reason', 'Article withdrawn'));
  reset role;
  if public.get_kinnso_article_walk('creator-article-demo') is not null then
    raise exception 'a revoked walk still answered its article link';
  end if;

  if has_function_privilege('anon', 'public.save_kinnso_walk_intent(uuid,text)', 'execute')
    or not has_function_privilege('anon', 'public.list_kinnso_public_walks(text,text)', 'execute')
    or not has_function_privilege('anon', 'public.get_kinnso_article_walk(text)', 'execute') then
    raise exception 'function grants are wrong';
  end if;
end $$;
rollback;`;
  execFileSync('docker', ['exec', '-i', dbContainer, 'psql', '-X', '-q', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    { input: sql, stdio: ['pipe', 'inherit', 'inherit'] });
});
