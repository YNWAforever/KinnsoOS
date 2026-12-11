-- The editor owns walkStopId. Snapshot id remains unique to each publication.
create function kinnso_internal.walk_stops(p_content jsonb)
returns table(day_no bigint, stop_no bigint, stop jsonb)
language sql immutable set search_path = '' as $$
  select d.ordinality, s.ordinality, s.value
  from jsonb_array_elements(p_content->'days') with ordinality d
  cross join lateral jsonb_array_elements(d.value->'stops') with ordinality s
$$;

create function kinnso_internal.check_walk_stop_ids(p_content jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if exists (select 1 from kinnso_internal.walk_stops(p_content) where stop ? 'walkStopId'
    group by stop->>'walkStopId' having count(*) > 1 or (stop->>'walkStopId') is null
    or (stop->>'walkStopId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'invalid_draft';
  end if;
end $$;

-- Legacy drafts have no ID. Match a published place or name only when both
-- directions agree. Identical visits can keep their snapshot IDs when the
-- editor loaded the exact published draft. Explicit IDs always take precedence.
create function kinnso_internal.walk_stop_lineage(p_guide uuid, p_previous integer, p_content jsonb, p_editor_read boolean default false)
returns table(day_no bigint, stop_no bigint, walk_id text, origin integer)
language sql stable set search_path = '' as $$
  with current_stops as materialized (select * from kinnso_internal.walk_stops(p_content)),
  prior as materialized (
    select s.day_no,s.stop_no,s.stop,coalesce(s.stop->>'walkStopId',s.stop->>'id') as id,
           coalesce((s.stop->>'walkOriginVersion')::integer,v.version) as origin,
           -- Publication advances the draft and creates its snapshot in one transaction.
           -- An editor without a draft reads its rows straight from that snapshot.
           case when d.guide_id is null then p_editor_read else
             d.xmin=v.xmin and d.updated_at=v.published_at and d.base_version=v.version
             and (p_editor_read or d.payload->'content'=p_content) end as same_snapshot
    from public.guide_versions v cross join lateral kinnso_internal.walk_stops(v.content) s
    left join kinnso_internal.guide_drafts d on d.guide_id=v.guide_id
    where v.guide_id=p_guide and v.version=p_previous and v.withdrawn_at is null
  ), matches as (
    select c.day_no,c.stop_no,p.id,p.origin,case
      when p.same_snapshot and (c.day_no,c.stop_no)=(p.day_no,p.stop_no) and (c.stop-'studioBlockId') <@ p.stop then 2
      when p.stop->>'description'=c.stop->>'description' then 1 else 0 end as confidence
    from current_stops c join prior p on case when c.stop->>'placeId' is not null
      then c.stop->>'placeId'=p.stop->>'placeId'
      else p.stop->>'placeId' is null and btrim(c.stop->>'title')=btrim(p.stop->>'title') end
    where not c.stop ? 'walkStopId' and not exists (select from current_stops taken where taken.stop->>'walkStopId'=p.id)
  ), candidates as (
    select *,rank() over (partition by day_no,stop_no order by confidence desc) as current_rank,
      rank() over (partition by id order by confidence desc) as prior_rank from matches
  ), best as (
    select *,count(*) over (partition by day_no,stop_no) as for_stop,count(*) over (partition by id) as for_prior
    from candidates where current_rank=1 and prior_rank=1
  )
  select c.day_no,c.stop_no,coalesce(c.stop->>'walkStopId',b.id),coalesce(p.origin,b.origin,p_previous+1)
  from current_stops c left join prior p on p.id=c.stop->>'walkStopId'
  left join best b on (b.day_no,b.stop_no)=(c.day_no,c.stop_no) and b.for_stop=1 and b.for_prior=1
$$;

create function kinnso_internal.walk_guide_content(p_guide uuid,p_previous integer,p_content jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare clean jsonb:=p_content; snapshot jsonb; s record; path text[];
begin
  perform kinnso_internal.check_walk_stop_ids(p_content);
  for s in select * from kinnso_internal.walk_stops(p_content) where stop ? 'walkStopId' loop
    clean:=clean #- array['days',(s.day_no-1)::text,'stops',(s.stop_no-1)::text,'walkStopId'];
  end loop;
  snapshot:=kinnso_internal.guide_content(clean);
  for s in select * from kinnso_internal.walk_stop_lineage(p_guide,p_previous,p_content) loop
    path:=array['days',(s.day_no-1)::text,'stops',(s.stop_no-1)::text];
    snapshot:=jsonb_set(snapshot,path,(snapshot #> path) || jsonb_build_object(
      'walkStopId',coalesce(s.walk_id,snapshot #>> (path||array['id'])), 'walkOriginVersion',s.origin));
  end loop;
  return snapshot;
end $$;

-- Keep the existing authorization, request digest and replay, studio permits,
-- revision locks and pilot approval chain around the original domain writers.
do $$
declare definition text; original text; updated text;
begin
  definition:=pg_get_functiondef('kinnso_internal.legacy_save_kinnso_guide_draft(uuid,integer,uuid,jsonb)'::regprocedure);
  original:=$src$perform kinnso_internal.keys(stop,array['title','description','placeId','startMinuteOfDay','durationMinutes']);$src$;
  updated:=replace(definition,original,replace(original,'''durationMinutes''','''durationMinutes'',''walkStopId'''));
  if updated=definition then raise exception 'unexpected draft stop validator'; end if;
  definition:=replace(updated,$src$(stop-'description')$src$,$src$(stop-'description'-'walkStopId')$src$);
  if updated=definition then raise exception 'unexpected draft stop input'; end if;
  updated:=replace(definition,'for day in select value', $src$perform kinnso_internal.check_walk_stop_ids(p_payload->'content');
  for day in select value$src$);
  if updated=definition then raise exception 'unexpected draft validation'; end if;
  execute updated;

  definition:=pg_get_functiondef('kinnso_internal.legacy_publish_guide_version(uuid,integer,uuid,jsonb)'::regprocedure);
  updated:=replace(definition,'content:=kinnso_internal.guide_content(p_content);',
    'content:=kinnso_internal.walk_guide_content(g.id,ver,p_content);');
  if updated=definition then raise exception 'unexpected guide publisher'; end if;
  execute updated;
end $$;

-- Include legacy identity hints outside the authored payload. Studio compares
-- the exact confirmed payload on acknowledgement and replay.
alter function kinnso_internal.creator_draft_snapshot(uuid) rename to creator_draft_without_walk_ids;
create function kinnso_internal.creator_draft_snapshot(p_id uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare draft jsonb; previous integer; hints jsonb;
begin
  draft:=kinnso_internal.creator_draft_without_walk_ids(p_id);
  if draft->'payload'->'content'->'days' is null then return draft; end if;
  select base_version into previous from kinnso_internal.guide_drafts where guide_id=p_id;
  select jsonb_object_agg((day_no-1)::text||':'||(stop_no-1)::text,walk_id) into hints
    from kinnso_internal.walk_stop_lineage(p_id,coalesce(previous,(draft->>'publishedVersion')::integer),draft->'payload'->'content',true)
    where walk_id is not null;
  return draft || jsonb_build_object('walkStopIds',coalesce(hints,'{}'::jsonb));
end $$;

revoke all on function kinnso_internal.walk_stops(jsonb),kinnso_internal.check_walk_stop_ids(jsonb),
  kinnso_internal.walk_stop_lineage(uuid,integer,jsonb,boolean),kinnso_internal.walk_guide_content(uuid,integer,jsonb),
  kinnso_internal.creator_draft_snapshot(uuid) from public,anon,authenticated,service_role;
