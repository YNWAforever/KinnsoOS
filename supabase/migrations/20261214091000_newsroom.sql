-- Apply after the photo library. Database owner rollout (false closes the editor
-- without removing publications or undoing withdrawals):
-- update kinnso_internal.runtime_flags set enabled=true, updated_at=now() where flag='newsroom';
begin;

insert into kinnso_internal.runtime_flags(flag,enabled) values ('newsroom',false)
  on conflict (flag) do nothing;

-- One lockable identity per URL slug, shared by all translations.
create table kinnso_internal.newsroom_articles (
  slug text collate "C" primary key check (
    slug ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,115}$' and lower(slug)<>'taipei-101'
    and lower(slug) not like '%tips-travel-taiwan-taipei-101-info%'),
  category text collate "C" not null check (category in ('destinations','shopping','dining'))
);

-- Preserve legacy case in links, but never create a second case alias.
create unique index newsroom_canonical_slug on kinnso_internal.newsroom_articles(lower(slug));

-- Private snapshots are append-only. Neither the actor nor restore provenance
-- belongs in the draft JSON returned to clients.
create table kinnso_internal.newsroom_versions (
  slug text collate "C" references kinnso_internal.newsroom_articles(slug),
  locale text collate "C" check (locale in ('en','zh-HK','zh-tw','zh-cn','ja','ko','th')),
  revision integer check (revision>0),
  action text not null check (action in ('save','review','publish','withdraw','restore')),
  actor_id uuid not null,
  updated_at timestamptz not null,
  draft jsonb not null,
  photo_id uuid generated always as ((draft->>'photoId')::uuid) stored
    references public.newsroom_photos(id),
  restored_from integer,
  primary key(slug,locale,revision),
  foreign key(slug,locale,restored_from) references kinnso_internal.newsroom_versions,
  check ((action='restore')=(restored_from is not null) and restored_from<revision)
);
create index newsroom_version_photos on kinnso_internal.newsroom_versions(photo_id)
  where photo_id is not null;

-- Only publish and withdraw move public_revision. A withdrawal version can
-- itself contain an unpublished working draft, so never project its content.
create table kinnso_internal.newsroom_editions (
  slug text collate "C",
  locale text collate "C",
  source_id bigint check (source_id>0 and source_id<>387),
  revision integer not null,
  public_revision integer check (public_revision<=revision),
  published_at timestamptz, -- first newsroom publication, preserved across withdrawals
  state text not null check (state in ('draft','review','published','withdrawn')),
  primary key(slug,locale),
  foreign key(slug,locale,revision) references kinnso_internal.newsroom_versions,
  foreign key(slug,locale,public_revision) references kinnso_internal.newsroom_versions
);
create index newsroom_by_locale on kinnso_internal.newsroom_editions(locale,slug);

alter table kinnso_internal.newsroom_articles enable row level security;
alter table kinnso_internal.newsroom_versions enable row level security;
alter table kinnso_internal.newsroom_editions enable row level security;
revoke all on kinnso_internal.newsroom_articles, kinnso_internal.newsroom_versions,
  kinnso_internal.newsroom_editions from public,anon,authenticated,service_role;

create function kinnso_internal.newsroom_immutable() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  raise exception 'immutable_version';
end $$;
revoke all on function kinnso_internal.newsroom_immutable() from public,anon,authenticated,service_role;
create trigger newsroom_immutable before update or delete or truncate on kinnso_internal.newsroom_versions
  for each statement execute function kinnso_internal.newsroom_immutable();

-- A writer takes FOR SHARE on the photo before referencing it. Retirement
-- updates the same row and must check both pointers after acquiring its lock.
-- Historical photos can retire, but restoring them requires a fresh check.
create function kinnso_internal.newsroom_guard_retirement() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if exists (
    select from kinnso_internal.newsroom_versions v
    join kinnso_internal.newsroom_editions e using (slug,locale)
    where v.photo_id=old.id and (v.revision=e.revision or
      (v.revision=e.public_revision and v.action='publish'))
  ) then raise exception 'photo_in_use'; end if;
  return new;
end $$;
revoke all on function kinnso_internal.newsroom_guard_retirement() from public,anon,authenticated,service_role;
create trigger newsroom_guard_retirement before update of retired on public.newsroom_photos
  for each row when (new.retired and not old.retired)
  execute function kinnso_internal.newsroom_guard_retirement();

-- Bind imported snapshots to their active source every time, including the
-- photo endpoint. Missing, replaced or deactivated imports fail closed.
create view kinnso_internal.newsroom_releases with (security_invoker=true) as
  select a.category,e.slug,e.locale,e.source_id is not null as imported,
    v.revision,v.updated_at,e.published_at,
    -- An active original remains live until the first explicit public action.
    -- Its content still comes from the original reader, never from a draft.
    case when v.revision is null then e.source_id is not null and c.active is true
      else v.action='publish' and (e.source_id is null or c.active is true) end as live,
    case when v.action='publish' and (e.source_id is null or c.active) then v.draft end as draft,
    case when v.action='publish' and (e.source_id is null or c.active) then v.photo_id end as photo_id
  from kinnso_internal.newsroom_editions e
  join kinnso_internal.newsroom_articles a using (slug)
  left join kinnso_internal.newsroom_versions v on v.slug=e.slug and v.locale=e.locale
    and v.revision=e.public_revision
  left join public.editorial_copies c on c.edition=lower(e.locale) and c.slug=e.slug
    and c.category=a.category and c.source_id=e.source_id;
revoke all on kinnso_internal.newsroom_releases from public,anon,authenticated,service_role;

create function public.newsroom_photo_live(p_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists (
    select from kinnso_internal.newsroom_releases r
    join public.newsroom_photos p on p.id=r.photo_id
    where p.id=p_id and not p.retired
  );
$$;
revoke all on function public.newsroom_photo_live(uuid) from public,anon,authenticated,service_role;
grant execute on function public.newsroom_photo_live(uuid) to service_role;

-- Shared validation for both RPCs. Reject coercion of numbers, booleans or
-- JSON null into text. The public reader accepts only a key or a page.
create function kinnso_internal.newsroom_input(p_action text,p_input jsonb) returns void
language plpgsql immutable set search_path=pg_catalog as $$
declare
  fields text[] := array['category','slug','locale'];
  s text collate "C" := p_input->>'slug';
begin
  if jsonb_typeof(p_input) is distinct from 'object' then raise exception 'invalid_input'; end if;
  if coalesce(p_input->>'locale','') not in ('en','zh-HK','zh-tw','zh-cn','ja','ko','th')
    then raise exception 'invalid_locale'; end if;
  if p_action in ('list','catalog') then
    fields := array['locale','offset','limit'];
    if p_action='list' then
      fields := array_append(fields,'q');
      if jsonb_typeof(p_input->'q') is distinct from 'string' or length(p_input->>'q')>500
        then raise exception 'invalid_query'; end if;
    end if;
    if p_input-fields <> '{}'::jsonb
      or jsonb_typeof(p_input->'offset') is distinct from 'number'
      or (p_input->>'offset') !~ '^[0-9]{1,9}$'
      or jsonb_typeof(p_input->'limit') is distinct from 'number'
      or (p_input->>'limit') !~ '^([1-9][0-9]{0,2}|1000)$'
      then raise exception 'invalid_page'; end if;
    return;
  end if;
  if coalesce(p_input->>'category','') not in ('destinations','shopping','dining')
    then raise exception 'invalid_category'; end if;
  if jsonb_typeof(p_input->'slug') is distinct from 'string'
    or s !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,115}$' or lower(s)='taipei-101'
    or lower(s) like '%tips-travel-taiwan-taipei-101-info%'
    then raise exception 'invalid_slug'; end if;
  if p_action not in ('get','history','languages') then
    if jsonb_typeof(p_input->'revision') is distinct from 'number'
      or (p_input->>'revision') !~ '^[0-9]{1,9}$' then raise exception 'invalid_revision'; end if;
    if p_action='save' then
      fields := fields || array['revision','imported','draft'];
      if jsonb_typeof(p_input->'imported') is distinct from 'boolean'
        then raise exception 'invalid_import'; end if;
    else
      fields := fields || array['revision','confirm','fromRevision'];
      if (p_input ? 'confirm' and jsonb_typeof(p_input->'confirm')<>'boolean')
        or (p_action in ('publish','withdraw') and p_input->'confirm' is distinct from 'true'::jsonb)
        then raise exception 'invalid_confirmation'; end if;
      if (p_action='restore' or p_input ? 'fromRevision') and
        (jsonb_typeof(p_input->'fromRevision') is distinct from 'number'
          or (p_input->>'fromRevision') !~ '^[1-9][0-9]{0,8}$')
        then raise exception 'invalid_revision'; end if;
    end if;
  end if;
  if p_input-fields <> '{}'::jsonb then raise exception 'invalid_input'; end if;
end $$;
revoke all on function kinnso_internal.newsroom_input(text,jsonb) from public,anon,authenticated,service_role;

create function kinnso_internal.newsroom_check_draft(d jsonb,complete boolean) returns void
language plpgsql set search_path=pg_catalog as $$
declare
  field text;
  sizes constant jsonb := '{"title":310,"description":500,"author":256,"body":150000,"alt":300}';
  value_ text;
begin
  if jsonb_typeof(d) is distinct from 'object' then raise exception 'invalid_draft'; end if;
  if d-array['title','description','author','body','photoId','alt'] <> '{}'::jsonb
    or not (d ? 'photoId') then raise exception 'invalid_draft'; end if;
  for field in select jsonb_object_keys(sizes) loop
    value_ := d->>field;
    if jsonb_typeof(d->field) is distinct from 'string' or length(value_)>(sizes->>field)::int
      or value_ collate "C" ~ U&'[\0001-\0008\000B\000C\000E-\001F\007F-\009F\202A-\202E\2066-\2069]'
      or (field<>'body' and value_ ~ E'[\\n\\r<>]')
      or (complete and (field<>'alt' or d->>'photoId' is not null)
        and value_ !~ U&'[^[:space:]\00A0\2000-\200B\2028\2029\202F\205F\3000\FEFF]')
      then raise exception 'invalid_draft'; end if;
  end loop;
  if d->'photoId' <> 'null'::jsonb then
    if jsonb_typeof(d->'photoId')<>'string' or (d->>'photoId') collate "C"
      !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then raise exception 'invalid_photo'; end if;
    perform from public.newsroom_photos where id=(d->>'photoId')::uuid and not retired for share;
    if not found then raise exception 'invalid_photo'; end if;
  end if;
end $$;
revoke all on function kinnso_internal.newsroom_check_draft(jsonb,boolean) from public,anon,authenticated,service_role;

create function public.newsroom_edit(p_action text,p_input jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor_id constant uuid := kinnso_internal.actor();
  session_end timestamptz;
  lang text collate "C" := p_input->>'locale';
  article_slug text collate "C" := p_input->>'slug';
  section text := p_input->>'category';
  stored_category text;
  stored_slug text;
  written_at timestamptz;
  search_term text;
  head kinnso_internal.newsroom_editions;
  copy_row record;
  imported_id bigint;
  payload jsonb;
  previous integer;
  expected integer;
  result jsonb;
begin
  -- Validate every call before revealing whether the key or photo exists.
  select s.not_after into session_end from auth.sessions s
    where s.user_id=actor_id and s.id::text=auth.jwt()->>'session_id'
      and (s.not_after is null or s.not_after>clock_timestamp()) for share;
  if not found then raise exception 'unauthenticated'; end if;
  perform from auth.users u join public.kinnso_ops_members m on m.user_id=u.id
    where u.id=actor_id and m.status='active' and u.deleted_at is null
      and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share of u,m;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;
  perform from kinnso_internal.runtime_flags where flag='newsroom' and enabled for share;
  if not found then raise exception 'forbidden' using errcode='42501'; end if;

  if p_action='photo' then
    if jsonb_typeof(p_input) is distinct from 'object' then raise exception 'invalid_input'; end if;
    if p_input-'id'<>'{}'::jsonb or jsonb_typeof(p_input->'id') is distinct from 'string'
      or (p_input->>'id') collate "C"
        !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then raise exception 'invalid_photo'; end if;
    return (select kinnso_internal.newsroom_photo_info(p) from public.newsroom_photos p
      where p.id=(p_input->>'id')::uuid and not p.retired);
  end if;
  if p_action is null or p_action not in
    ('list','get','history','languages','save','review','publish','withdraw','restore')
    then raise exception 'invalid_action'; end if;
  perform kinnso_internal.newsroom_input(p_action,p_input);

  if p_action='list' then
    search_term := lower(btrim(p_input->>'q'));
    with matches as (
      select a.category,e.slug,e.locale,e.revision,e.state,v.updated_at,
        v.draft->>'title' as title, r.live
      from kinnso_internal.newsroom_editions e
      join kinnso_internal.newsroom_articles a using (slug)
      join kinnso_internal.newsroom_versions v using (slug,locale,revision)
      join kinnso_internal.newsroom_releases r using (slug,locale)
      where e.locale=lang and (search_term='' or strpos(lower(e.slug),search_term)>0
        or strpos(lower(v.draft->>'title'),search_term)>0)
    ), page as (
      select * from matches order by updated_at desc,slug
      limit (p_input->>'limit')::integer offset (p_input->>'offset')::integer
    )
    select jsonb_build_object('total',(select count(*) from matches),'items',
      coalesce(jsonb_agg(jsonb_build_object('category',category,'slug',slug,'locale',locale,
        'revision',revision,'state',state,'live',live,'updatedAt',updated_at,'title',title)
        order by updated_at desc,slug),'[]'::jsonb)) into result from page;
    return result;
  end if;

  if p_action='languages' then
    return (select coalesce(jsonb_agg(e.locale order by e.locale),'[]'::jsonb)
      from kinnso_internal.newsroom_editions e join kinnso_internal.newsroom_articles a using (slug)
      where e.slug=article_slug and a.category=section and e.locale<>lang);
  end if;
  if p_action='history' then
    return (select coalesce(jsonb_agg(jsonb_build_object('revision',h.revision,'action',h.action,
        'updatedAt',h.updated_at,'title',h.title) order by h.revision desc),'[]'::jsonb)
      from (select v.revision,v.action,v.updated_at,v.draft->>'title' as title
        from kinnso_internal.newsroom_versions v join kinnso_internal.newsroom_articles a using (slug)
        where v.slug=article_slug and v.locale=lang and a.category=section
        order by v.revision desc limit 30) h);
  end if;

  if p_action<>'get' then
    expected := (p_input->>'revision')::integer;
    -- Concurrent first saves (including distinct locales) meet at the slug PK.
    if p_action='save' and expected=0 then
      insert into kinnso_internal.newsroom_articles(slug,category) values(article_slug,section)
        on conflict do nothing;
    end if;
    select a.category,a.slug into stored_category,stored_slug from kinnso_internal.newsroom_articles a
      where lower(a.slug)=lower(article_slug) for update;
    if not found then raise exception 'article_not_found'; end if;
    if stored_slug<>article_slug then raise exception 'invalid_slug'; end if;
    if stored_category<>section then raise exception 'invalid_category'; end if;
    select e.* into head from kinnso_internal.newsroom_editions e
      where e.slug=article_slug and e.locale=lang for update;
    if not found and (p_action<>'save' or expected<>0) then raise exception 'article_not_found'; end if;
    if expected<>coalesce(head.revision,0) then raise exception 'revision_conflict'; end if;

    -- Never accept client provenance as authority. Check all languages for
    -- collisions, and the exact lower-case edition for import rights.
    for copy_row in
      select c.edition,c.slug,c.category,c.active,c.source_id from public.editorial_copies c
      where lower(c.slug)=lower(article_slug) order by c.edition,c.slug for share
    loop
      if copy_row.slug<>article_slug then raise exception 'invalid_slug'; end if;
      if copy_row.category<>section then raise exception 'invalid_category'; end if;
      if copy_row.edition=lower(lang) then
        if not copy_row.active then raise exception 'invalid_import'; end if;
        imported_id := copy_row.source_id;
      end if;
    end loop;
    if (head.revision is not null and head.source_id is distinct from imported_id)
      or (p_action='save' and (p_input->>'imported')::boolean<>(imported_id is not null))
      then raise exception 'invalid_import'; end if;

    if p_action='save' then
      payload := p_input->'draft';
    else
      if p_action='restore' then previous := (p_input->>'fromRevision')::integer; end if;
      select v.draft into payload from kinnso_internal.newsroom_versions v
        where v.slug=article_slug and v.locale=lang and v.revision=coalesce(previous,head.revision);
      if not found then raise exception 'invalid_revision'; end if;
    end if;
    case p_action
      when 'review' then
        if head.state<>'draft' then raise exception 'invalid_state'; end if;
        head.state := 'review';
      when 'publish' then
        if head.state<>'review' then raise exception 'invalid_state'; end if;
        head.state := 'published';
        head.public_revision := expected+1;
      when 'withdraw' then
        if not exists (select from kinnso_internal.newsroom_releases r
          where r.slug=article_slug and r.locale=lang and r.live)
          then raise exception 'invalid_state'; end if;
        head.state := 'withdrawn';
        head.public_revision := expected+1;
      else
        head.state := 'draft';
    end case;

    perform kinnso_internal.newsroom_check_draft(payload,p_action in ('review','publish'));
    written_at := clock_timestamp();
    if p_action='publish' then head.published_at := coalesce(head.published_at,written_at); end if;
    if session_end<=written_at then raise exception 'unauthenticated'; end if;
    insert into kinnso_internal.newsroom_versions
      (slug,locale,revision,action,actor_id,updated_at,draft,restored_from)
      values(article_slug,lang,expected+1,p_action,actor_id,written_at,payload,previous);
    insert into kinnso_internal.newsroom_editions as e
      (slug,locale,source_id,revision,public_revision,published_at,state)
      values(article_slug,lang,imported_id,expected+1,head.public_revision,head.published_at,head.state)
      on conflict (slug,locale) do update set revision=excluded.revision,
        public_revision=excluded.public_revision,published_at=excluded.published_at,state=excluded.state;
  end if;

  return (select jsonb_build_object('category',a.category,'slug',e.slug,'locale',e.locale,
      'revision',e.revision,'state',e.state,'live',r.live,'updatedAt',v.updated_at,
      'draft',v.draft,'imported',e.source_id is not null)
    from kinnso_internal.newsroom_editions e
    join kinnso_internal.newsroom_articles a using (slug)
    join kinnso_internal.newsroom_versions v using (slug,locale,revision)
    join kinnso_internal.newsroom_releases r using (slug,locale)
    where e.slug=article_slug and e.locale=lang and a.category=section);
end $$;
revoke all on function public.newsroom_edit(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.newsroom_edit(text,jsonb) to authenticated;

-- This service-only projection never follows the working revision. The title,
-- version and timestamps in the catalog belong to the public action alone.
create function public.newsroom_public(p_input jsonb) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  result jsonb;
begin
  if p_input ?| array['offset','limit'] then
    perform kinnso_internal.newsroom_input('catalog',p_input);
    with releases as (
      select r.category,r.slug,r.locale,r.imported,r.revision,r.updated_at,r.published_at,
        r.live,coalesce(r.draft->>'title','') as title
      from kinnso_internal.newsroom_releases r where r.revision is not null and r.locale=p_input->>'locale'
    ), page as (
      select * from releases order by updated_at desc,slug
      limit (p_input->>'limit')::integer offset (p_input->>'offset')::integer
    )
    select jsonb_build_object('total',(select count(*) from releases),'items',
      coalesce(jsonb_agg(jsonb_build_object('category',category,'slug',slug,'locale',locale,
        'title',title,'revision',revision,'state',case when live then 'published' else 'withdrawn' end,
        'live',live,'updatedAt',updated_at,'imported',imported,
        'publishedAt',case when live then published_at end)
        order by updated_at desc,slug),'[]'::jsonb)) into result from page;
    return result;
  end if;
  perform kinnso_internal.newsroom_input('get',p_input);
  return (select case when r.draft is null then '{"withdrawn":true}'::jsonb
    else jsonb_build_object('withdrawn',false,'draft',r.draft,'imported',r.imported,
      'publishedAt',r.published_at,'updatedAt',r.updated_at,
      'photo',case when p.id is not null then kinnso_internal.newsroom_photo_info(p) end) end
    from kinnso_internal.newsroom_releases r
    left join public.newsroom_photos p on p.id=r.photo_id and not p.retired
    where r.revision is not null and r.slug=p_input->>'slug' and r.locale=p_input->>'locale' and r.category=p_input->>'category');
end $$;
revoke all on function public.newsroom_public(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.newsroom_public(jsonb) to service_role;

-- Check the exact edition and runtime holds in the app before reading bytes.
create function public.newsroom_photo_sources(p_id uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object('locale',r.locale,'slug',r.slug,'category',r.category)
    order by r.locale,r.slug),'[]'::jsonb)
  from kinnso_internal.newsroom_releases r
  join public.newsroom_photos p on p.id=r.photo_id
  where r.live and p.id=p_id and not p.retired;
$$;
revoke all on function public.newsroom_photo_sources(uuid) from public,anon,authenticated,service_role;
grant execute on function public.newsroom_photo_sources(uuid) to service_role;

commit;
