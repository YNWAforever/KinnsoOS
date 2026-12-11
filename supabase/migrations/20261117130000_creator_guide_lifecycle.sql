-- C4a: creator guide recency and explicit unpublish.
--
-- The existing list is ordered by guide UUID and exposes no last-updated time,
-- so creators cannot find their newest work. The existing withdrawal command
-- withdraws structured versions but leaves the guide publicly listed. This
-- migration adds a stable (updated_at, id) cursor and an owner-only unpublish
-- command. Unpublish changes only guides.status; the existing source_removed
-- trigger keeps its current reader-copy semantics, and published versions are
-- retained for history and republication.

create or replace function kinnso_internal.legacy_creator_draft_snapshot(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',g.id,'revision',coalesce(d.revision,0),
 'publishedVersion',coalesce((select max(version) from public.guide_versions where guide_id=g.id),0),
 'sourceChanged',d.guide_id is not null and d.base_version<>coalesce((select max(version) from public.guide_versions where guide_id=g.id),0),
 'hasNewerDraftEdits',d.guide_id is not null and d.base_version<coalesce((select max(version) from public.guide_versions where guide_id=g.id),0),
 'updatedAt',g.updated_at,
 'title',g.title,'city',g.city,'summary',g.summary,'status',g.status,
 'payload',coalesce(d.payload,jsonb_build_object('title',g.title,'city',g.city,'summary',g.summary,'content',
  (select jsonb_build_object('days',(select jsonb_agg(jsonb_build_object('offset',day->'offset','title',day->'title','stops',
   (select jsonb_agg(jsonb_build_object('title',stop->'title','description',stop->'description','placeId',stop->'placeId',
    'startMinuteOfDay',stop->'startMinuteOfDay','durationMinutes',stop->'durationMinutes') order by stop_index)
    from jsonb_array_elements(day->'stops') with ordinality as s(stop,stop_index))) order by day_index)
   from jsonb_array_elements(v.content->'days') with ordinality as a(day,day_index)))
   from public.guide_versions v where guide_id=g.id order by version desc limit 1))))
 from public.guides g left join kinnso_internal.guide_drafts d on d.guide_id=g.id where g.id=p_id;
$$;

create or replace function public.list_kinnso_creator_guides(
 p_after_at timestamptz default null,
 p_after_id uuid default null
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=kinnso_internal.actor(); raw jsonb; page jsonb;
begin
 if (p_after_at is null) <> (p_after_id is null) then raise exception 'invalid_cursor'; end if;
 select coalesce(jsonb_agg(kinnso_internal.creator_draft_snapshot(g.id) order by g.updated_at desc,g.id desc),'[]')
   into raw
 from (
  select id,updated_at from public.guides
  where creator_id=actor
    and (p_after_at is null or (updated_at,id)<(p_after_at,p_after_id))
  order by updated_at desc,id desc
  limit 21
 ) g;
 page:=case when jsonb_array_length(raw)>20 then raw-20 else raw end;
 return jsonb_build_object(
  'items',page,
  'nextCursor',case when jsonb_array_length(raw)>20
   then jsonb_build_object('updatedAt',raw->19->>'updatedAt','id',raw->19->>'id')
   else null end
 );
end $$;

create function public.unpublish_kinnso_guide(
 p_guide_id uuid,
 p_expected_revision integer,
 p_request_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=kinnso_internal.actor();
 g public.guides;
 d kinnso_internal.guide_drafts;
 prior kinnso_internal.creator_requests;
 digest text;
 result jsonb;
 ver integer;
begin
 if not exists(select 1 from public.creators where id=actor and status='active') then
  raise exception 'creator_required';
 end if;
 if p_guide_id is null or p_request_id is null or p_expected_revision is null or p_expected_revision<1 then
  raise exception 'invalid_draft';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||p_request_id::text,0));
 digest:=kinnso_internal.request_digest(jsonb_build_object('action','unpublishGuide','id',p_guide_id,'expected',p_expected_revision)::text);
 select * into prior from kinnso_internal.creator_requests where actor_id=actor and request_id=p_request_id;
 if found then
  if prior.digest<>digest then raise exception 'idempotency_conflict'; end if;
  return prior.result;
 end if;
 select * into g from public.guides where id=p_guide_id and creator_id=actor for update;
 if not found then raise exception 'guide_not_found'; end if;
 select * into d from kinnso_internal.guide_drafts where guide_id=p_guide_id for update;
 if not found then raise exception 'guide_not_found'; end if;
 if d.revision<>p_expected_revision then raise exception 'revision_conflict'; end if;
 select coalesce(max(version),0) into ver from public.guide_versions where guide_id=p_guide_id;
 if g.status='published' then
  update public.guides set status='draft' where id=p_guide_id;
 end if;
 result:=jsonb_build_object(
  'draft',kinnso_internal.creator_draft_snapshot(p_guide_id),
  'publishedVersion',ver,
  'changed',g.status='published'
 );
 insert into kinnso_internal.creator_requests values(actor,p_request_id,digest,result,now());
 return result;
end $$;

revoke all on function kinnso_internal.legacy_creator_draft_snapshot(uuid) from public,anon,authenticated,service_role;
revoke all on function public.list_kinnso_creator_guides(timestamptz,uuid) from public,anon,service_role;
revoke all on function public.unpublish_kinnso_guide(uuid,integer,uuid) from public,anon,service_role;
grant execute on function public.list_kinnso_creator_guides(timestamptz,uuid) to authenticated;
grant execute on function public.unpublish_kinnso_guide(uuid,integer,uuid) to authenticated;
