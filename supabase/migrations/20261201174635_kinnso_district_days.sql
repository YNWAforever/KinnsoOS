-- A review names two immutable walk approvals and the exact connecting observation.
create table kinnso_internal.district_days (
 id uuid primary key, market text not null check (market in ('west-kowloon','xinyi')),
 first_id uuid not null references kinnso_internal.walk_publications on delete cascade,
 second_id uuid not null references kinnso_internal.walk_publications on delete cascade,
 title text not null check (length(trim(title)) between 1 and 180), connection jsonb not null,
 evidence text not null check (length(trim(evidence)) between 1 and 1000), reviewer uuid not null,
 predecessor uuid, reviewed jsonb not null, published_at timestamptz, suspended boolean not null default false,
 check (first_id<>second_id)
);
create unique index district_live_market on kinnso_internal.district_days(market) where published_at is not null and not suspended;
create index district_first_publication on kinnso_internal.district_days(first_id);
create index district_second_publication on kinnso_internal.district_days(second_id);
alter table kinnso_internal.district_days enable row level security;
revoke all on kinnso_internal.district_days from public,anon,authenticated,service_role;

create function kinnso_internal.district_walk(publication uuid, market text) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('id',w.walk_id,'publicationId',w.id,'locale',w.locale,'article',w.article_slug,
   'title',g.title,'credit',jsonb_build_object('guideId',g.id,'version',v.version,'name',g.creator_name),
   'fieldDirections',v.content#>'{days,0,fieldDirections}', 'stops',(
      select jsonb_agg(jsonb_build_object('walkStopId',s->>'walkStopId','name',s->>'title','detail',s->>'description',
        'id','stop:'||g.id::text||':'||(s->>'walkStopId')) order by n)
      from jsonb_array_elements(v.content#>'{days,0,stops}') with ordinality x(s,n)))
 from kinnso_internal.walk_publications w join public.guides g on g.id=w.guide_id
 join public.guide_versions v on (v.guide_id,v.version)=(g.id,w.guide_version)
 where w.id=publication and w.destination_slug=market and w.locale=case market when 'west-kowloon' then 'zh-hk' when 'xinyi' then 'zh-tw' end
   and w.article_slug is not null and v.content#>'{days,0,fieldDirections}' is not null
   and public.get_kinnso_walk_publication(w.walk_id)->>'id'=w.id::text
$$;
create function public.get_kinnso_district_day(p_market text) returns jsonb language sql stable security definer set search_path='' as $$
 select d.reviewed from kinnso_internal.district_days d where d.market=p_market and not d.suspended and d.published_at is not null
 and d.reviewed->'first'=kinnso_internal.district_walk(d.first_id,d.market)
 and d.reviewed->'second'=kinnso_internal.district_walk(d.second_id,d.market)
$$;

create function public.admin_kinnso_district_day(p_edition uuid,p_action text,p_input jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=kinnso_internal.actor(); d kinnso_internal.district_days; a jsonb; b jsonb; c jsonb; result jsonb;
 market_ text; key_ text; current_id uuid; stamp text; existing boolean;
begin
 if not exists(select 1 from public.kinnso_ops_members where user_id=actor and status='active' and role in ('owner','admin') for share) then raise exception 'forbidden'; end if;
 if p_action='options' then
   return jsonb_build_object('walks',coalesce((select jsonb_agg(item) from (
     select kinnso_internal.district_walk(w.id,w.destination_slug) as item from kinnso_internal.walk_publications w
     where w.status='approved' and w.destination_slug in ('west-kowloon','xinyi') order by w.approved_at desc limit 100) x where item is not null),'[]'::jsonb),
     'editions',coalesce((select jsonb_agg(jsonb_build_object('id',id,'market',market,'title',title)) from kinnso_internal.district_days where not suspended and published_at is not null),'[]'::jsonb));
 end if;
 if p_edition is null or p_action is null or p_action not in ('preview','publish','suspend') then raise exception 'invalid_command'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_edition::text,37));
 select * into d from kinnso_internal.district_days where id=p_edition; existing:=found;
 if p_action='preview' then
   perform kinnso_internal.keys(p_input,array['market','firstId','secondId','title','connection','evidence']);
   market_:=p_input->>'market'; c:=p_input->'connection';
   if not (p_input ?& array['market','firstId','secondId','title','connection','evidence']) or jsonb_typeof(c) is distinct from 'object' then raise exception 'invalid_command'; end if;
   perform kinnso_internal.keys(c,array['from','to','minutes','directions','arrival','access','checkedOn']);
   foreach key_ in array array['from','to','directions','arrival','access','checkedOn'] loop
     if jsonb_typeof(c->key_) is distinct from 'string' or length(trim(c->>key_)) not between 1 and (case key_ when 'directions' then 1000 when 'access' then 500 when 'arrival' then 240 else 36 end) then raise exception 'invalid_command'; end if;
   end loop;
   stamp:=c->>'checkedOn';
   if stamp !~ '^\d{4}-\d{2}-\d{2}$' or to_char(stamp::date,'YYYY-MM-DD')<>stamp or stamp::date>(now() at time zone 'Asia/Hong_Kong')::date
      or jsonb_typeof(c->'minutes') is distinct from 'number' or c->>'minutes' !~ '^[1-9][0-9]{0,2}$' then raise exception 'invalid_command'; end if;
 elsif not existing then raise exception 'source_unavailable'; else market_:=d.market; end if;
 perform pg_advisory_xact_lock(hashtextextended(market_,38));
 select id into current_id from kinnso_internal.district_days where market=market_ and published_at is not null and not suspended;
 if p_action='preview' then
   a:=kinnso_internal.district_walk((p_input->>'firstId')::uuid,market_); b:=kinnso_internal.district_walk((p_input->>'secondId')::uuid,market_);
   if a is null or b is null or a->>'id'=b->>'id' or a->>'article'=b->>'article' or a#>>'{credit,guideId}'=b#>>'{credit,guideId}'
     or c->>'from' is distinct from a#>>'{stops,2,walkStopId}' or c->>'to' is distinct from b#>>'{stops,0,walkStopId}' then raise exception 'source_unavailable'; end if;
   result:=jsonb_build_object('id',p_edition,'market',market_,'title',p_input->>'title','locale',a->>'locale','firstId',a->'publicationId','secondId',b->'publicationId','first',a,'second',b,'connection',c);
   if existing then
     if d.reviewed<>result or d.evidence is distinct from p_input->>'evidence' or d.reviewer<>actor then raise exception 'idempotency_conflict'; end if;
   else
     insert into kinnso_internal.district_days(id,market,first_id,second_id,title,connection,evidence,reviewer,predecessor,reviewed)
     values(p_edition,market_,(a->>'publicationId')::uuid,(b->>'publicationId')::uuid,p_input->>'title',c,p_input->>'evidence',actor,current_id,result);
   end if;
   return result;
 end if;
 if p_action='suspend' then
   if d.published_at is null then raise exception 'invalid_command'; end if;
   update kinnso_internal.district_days set suspended=true where id=d.id;
 else
   if current_id=d.id then return d.reviewed; end if;
   if d.published_at is not null or current_id is distinct from d.predecessor then raise exception 'revision_conflict'; end if;
   perform 1 from kinnso_internal.walk_publications w join public.guides g on g.id=w.guide_id
    join public.guide_versions v on (v.guide_id,v.version)=(w.guide_id,w.guide_version)
    join public.creators cr on cr.id=g.creator_id join public.destinations dest on dest.slug=w.destination_slug
    where w.id in(d.first_id,d.second_id) order by w.id for share of w,g,v,cr,dest;
   if d.reviewed->'first' is distinct from kinnso_internal.district_walk(d.first_id,d.market)
     or d.reviewed->'second' is distinct from kinnso_internal.district_walk(d.second_id,d.market) then raise exception 'source_unavailable'; end if;
   update kinnso_internal.district_days set suspended=true where id=current_id;
   update kinnso_internal.district_days set published_at=clock_timestamp() where id=d.id;
 end if;
 return d.reviewed;
end $$;
revoke all on function kinnso_internal.district_walk(uuid,text),public.get_kinnso_district_day(text),public.admin_kinnso_district_day(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.get_kinnso_district_day(text) to anon,authenticated;
grant execute on function public.admin_kinnso_district_day(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
