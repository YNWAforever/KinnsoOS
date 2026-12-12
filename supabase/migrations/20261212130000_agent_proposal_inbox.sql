-- Private proposal intake. The server switch and this private flag must both be on.
insert into kinnso_internal.runtime_flags(flag,enabled) values ('agent_delivery',false)
  on conflict(flag) do nothing;

create table kinnso_internal.agent_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 50),
  kind text not null check (kind in ('trip','guide')),
  token_digest text not null unique check (token_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at = created_at + interval '24 hours'),
  revoked_at timestamptz,
  last_used_at timestamptz,
  unique(owner_id,id)
);
create index agent_connections_history on kinnso_internal.agent_connections(owner_id,created_at desc);
create table kinnso_internal.agent_receipts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  connection_id uuid not null,
  request_id uuid not null,
  draft_digest bytea not null,
  draft jsonb,
  created_at timestamptz not null,
  discarded_at timestamptz,
  check ((draft is null) = (discarded_at is not null)),
  unique(connection_id,request_id),
  foreign key(owner_id,connection_id) references kinnso_internal.agent_connections(owner_id,id) on delete cascade
);
create index agent_receipts_history on kinnso_internal.agent_receipts(owner_id,created_at desc);
alter table kinnso_internal.agent_connections enable row level security;
alter table kinnso_internal.agent_receipts enable row level security;
revoke all on kinnso_internal.agent_connections, kinnso_internal.agent_receipts from public,anon,authenticated,service_role;

-- SQL accepts normalized strings from the shared parser. Mirror its trim and control sets.
create function kinnso_internal.agent_inbox_text(v jsonb, n int) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(jsonb_typeof(v)='string' and char_length(v#>>'{}') between 1 and n
    and (v#>>'{}') !~ U&'[\0001-\001F\007F-\009F\061C\200E\200F\202A-\202E\2066-\2069]'
    and (v#>>'{}')=btrim(v#>>'{}',U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'),false);
$$;

create function kinnso_internal.agent_inbox_source(v jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare slug text; decoded text;
begin
  if not kinnso_internal.agent_inbox_text(v,180) then return false; end if;
  slug := substring(v#>>'{}' from
    '^https://(?:www\.kinnso\.ai|kinnso-os\.vercel\.app)/(?:en|zh-HK|zh-hk|zh-tw|zh-cn|ja|ko|th)/(?:articles/(?:destinations|dining|shopping)|g|guides|places?|attractions?|destinations)/([^/]+)$');
  if slug is null then return false; end if;
  if strpos(slug,'%')>0 then
    -- Only canonical UTF-8 escapes for non-ASCII bytes. No escaped ASCII or mixed spellings.
    if slug !~ '^(?:[A-Za-z0-9_.-]|%[89A-F][0-9A-F])+$' then return false; end if;
    select convert_from(string_agg(case when left(m[1],1)='%' then decode(substr(m[1],2),'hex')
      else convert_to(m[1],'UTF8') end,''::bytea order by i),'UTF8') into decoded
      from regexp_matches(slug,'(%..|.)','g') with ordinality as parts(m,i);
  else decoded := slug; end if;
  return decoded ~ U&'^[[:alnum:]][[:alnum:]\0300-\036F\0E31\0E34-\0E3A\0E47-\0E4E\3099\309A_.-]*$';
exception when character_not_in_repertoire or untranslatable_character then return false;
end $$;

create function kinnso_internal.agent_inbox_valid(v jsonb, kind text) returns boolean
language plpgsql immutable set search_path='' as $$
declare stop jsonb;
begin
  if v is null or octet_length(v::text)>65536 or jsonb_typeof(v)<>'object' then return false; end if;
  if v - array['version','kind','title','city','summary','stops'] <> '{}'::jsonb
    or v->'version' is distinct from '1'::jsonb or v->>'kind' is distinct from kind
    or not kinnso_internal.agent_inbox_text(v->'title',120)
    or not kinnso_internal.agent_inbox_text(v->'city',80)
    or not kinnso_internal.agent_inbox_text(v->'summary',1000)
    or jsonb_typeof(v->'stops') is distinct from 'array' then return false; end if;
  if jsonb_array_length(v->'stops') not between 1 and 10 then return false; end if;
  for stop in select value from jsonb_array_elements(v->'stops') loop
    if jsonb_typeof(stop)<>'object' then return false; end if;
    if stop - array['name','note','sourceUrl'] <> '{}'::jsonb
      or not kinnso_internal.agent_inbox_text(stop->'name',120)
      or not kinnso_internal.agent_inbox_text(stop->'note',360)
      or (stop ? 'sourceUrl' and not kinnso_internal.agent_inbox_source(stop->'sourceUrl'))
      then return false; end if;
  end loop;
  return true;
end $$;

create function kinnso_internal.agent_inbox_eligible(p_owner uuid,p_kind text) returns boolean
language sql set search_path='' as $$
  select exists(select from auth.users u where u.id=p_owner and u.deleted_at is null
    and not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until<=clock_timestamp()))
  and (p_kind='trip' or (p_kind='guide' and exists(select from public.creators where id=p_owner and status='active')));
$$;

-- Only the authenticated cookie client may list or remove its own data.
create function public.kinnso_agent_inbox(p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if kinnso_internal.actor() is distinct from p_actor then raise exception 'forbidden'; end if;
  return jsonb_build_object('actorId',p_actor,
    'enabled',exists(select from kinnso_internal.runtime_flags where flag='agent_delivery' and enabled),
    'connections',coalesce((select jsonb_agg(c order by c."createdAt" desc,c.id) from (
      select id,label,kind,created_at as "createdAt",expires_at as "expiresAt",
        revoked_at as "revokedAt",last_used_at as "lastUsedAt"
      from kinnso_internal.agent_connections where owner_id=p_actor order by created_at desc,id limit 50
    ) c),'[]'::jsonb),
    'drafts',coalesce((select jsonb_agg(d order by d."createdAt" desc,d.id) from (
      select id,connection_id as "connectionId",created_at as "createdAt",draft
      from kinnso_internal.agent_receipts where owner_id=p_actor and draft is not null
      order by created_at desc,id limit 20
    ) d),'[]'::jsonb));
end $$;

create function public.kinnso_agent_revoke(p_actor uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if kinnso_internal.actor() is distinct from p_actor then raise exception 'forbidden'; end if;
  update kinnso_internal.agent_connections set revoked_at=coalesce(revoked_at,clock_timestamp())
    where owner_id=p_actor and id=p_id;
  if not found then raise exception 'forbidden'; end if;
  return jsonb_build_object('id',p_id);
end $$;

create function public.kinnso_agent_discard(p_actor uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if kinnso_internal.actor() is distinct from p_actor then raise exception 'forbidden'; end if;
  update kinnso_internal.agent_receipts set draft=null,discarded_at=coalesce(discarded_at,clock_timestamp())
    where owner_id=p_actor and id=p_id;
  if not found then raise exception 'forbidden'; end if;
  return jsonb_build_object('id',p_id);
end $$;

-- Server supplies only the verified actor and session from the same cookie client.
-- Authenticated REST callers cannot mint grants directly when the server gate is off.
create function public.kinnso_agent_issue(p_actor uuid,p_session uuid,p_label text,p_kind text,p_digest text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t timestamptz; issued uuid;
begin
  if p_actor is null or p_session is null then raise exception 'unauthenticated'; end if;
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or p_kind is null or p_kind not in ('trip','guide')
    or not kinnso_internal.agent_inbox_text(to_jsonb(p_label),50) then raise exception 'invalid_grant'; end if;
  perform pg_advisory_xact_lock(hashtextextended('agent-inbox:'||p_actor::text,0));
  perform from kinnso_internal.runtime_flags where flag='agent_delivery' and enabled for share;
  if not found then raise exception 'agent_disabled'; end if;
  perform from auth.sessions where user_id=p_actor and id=p_session
    and (not_after is null or not_after>clock_timestamp()) for share;
  if not found then raise exception 'unauthenticated'; end if;
  if not kinnso_internal.agent_inbox_eligible(p_actor,p_kind) then raise exception 'forbidden'; end if;
  t := clock_timestamp();
  if (select count(*) from kinnso_internal.agent_connections
      where owner_id=p_actor and revoked_at is null and expires_at>t)>=3
    or (select count(*) from kinnso_internal.agent_connections
      where owner_id=p_actor and created_at>t-interval '24 hours')>=10 then raise exception 'agent_limit'; end if;
  -- At most 20 pending and 10 recent grants. Only retire expired history without pending drafts.
  if (select count(*) from kinnso_internal.agent_connections where owner_id=p_actor)>=50 then
    delete from kinnso_internal.agent_connections where id=(
      select c.id from kinnso_internal.agent_connections c where c.owner_id=p_actor and c.expires_at<=t
        and not exists(select from kinnso_internal.agent_receipts r where r.connection_id=c.id and r.draft is not null)
      order by c.created_at,c.id limit 1);
    if not found then raise exception 'agent_limit'; end if;
  end if;
  insert into kinnso_internal.agent_connections(owner_id,label,kind,token_digest,created_at,expires_at)
    values(p_actor,p_label,p_kind,p_digest,t,t+interval '24 hours') returning id into issued;
  return jsonb_build_object('id',issued,'expiresAt',t+interval '24 hours');
end $$;

create function public.kinnso_agent_authorized(p_digest text) returns boolean
language sql security definer set search_path='' as $$
  select exists(select from kinnso_internal.runtime_flags where flag='agent_delivery' and enabled)
    and exists(select from kinnso_internal.agent_connections c where c.token_digest=p_digest
      and c.revoked_at is null and c.expires_at>clock_timestamp()
      and kinnso_internal.agent_inbox_eligible(c.owner_id,c.kind));
$$;

create function public.kinnso_agent_submit(p_digest text,p_request uuid,p_draft jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  owner_key uuid; c kinnso_internal.agent_connections; prior kinnso_internal.agent_receipts;
  t timestamptz; fingerprint bytea; receipt uuid;
begin
  select owner_id into owner_key from kinnso_internal.agent_connections where token_digest=p_digest;
  if not found then raise exception 'forbidden'; end if;
  -- Serialize quotas across this owner's keys. Revocation and delivery contend on the same row.
  perform pg_advisory_xact_lock(hashtextextended('agent-inbox:'||owner_key::text,0));
  perform from kinnso_internal.runtime_flags where flag='agent_delivery' and enabled for share;
  if not found then raise exception 'forbidden'; end if;
  select * into c from kinnso_internal.agent_connections where token_digest=p_digest and owner_id=owner_key for update;
  if not found or c.revoked_at is not null or c.expires_at<=clock_timestamp()
    or not kinnso_internal.agent_inbox_eligible(owner_key,c.kind) then raise exception 'forbidden'; end if;
  if p_request is null or not kinnso_internal.agent_inbox_valid(p_draft,c.kind) then raise exception 'invalid_draft'; end if;
  fingerprint := sha256(convert_to(p_draft::text,'UTF8'));
  select * into prior from kinnso_internal.agent_receipts where connection_id=c.id and request_id=p_request;
  if found then
    if prior.draft_digest<>fingerprint then raise exception 'idempotency_conflict'; end if;
    return prior.id;
  end if;
  t := clock_timestamp();
  if (select count(*) from kinnso_internal.agent_receipts where owner_id=owner_key and draft is not null)>=20
    or (select count(*) from kinnso_internal.agent_receipts where owner_id=owner_key and created_at>t-interval '1 minute')>=5
    or (select count(*) from kinnso_internal.agent_receipts where connection_id=c.id)>=30
    then raise exception 'agent_limit'; end if;
  insert into kinnso_internal.agent_receipts(owner_id,connection_id,request_id,draft_digest,draft,created_at)
    values(owner_key,c.id,p_request,fingerprint,p_draft,t) returning id into receipt;
  update kinnso_internal.agent_connections set last_used_at=t where id=c.id;
  return receipt;
end $$;

revoke all on function
  kinnso_internal.agent_inbox_text(jsonb,int),
  kinnso_internal.agent_inbox_source(jsonb),
  kinnso_internal.agent_inbox_valid(jsonb,text),
  kinnso_internal.agent_inbox_eligible(uuid,text),
  public.kinnso_agent_inbox(uuid),
  public.kinnso_agent_revoke(uuid,uuid),
  public.kinnso_agent_discard(uuid,uuid),
  public.kinnso_agent_issue(uuid,uuid,text,text,text),
  public.kinnso_agent_authorized(text),
  public.kinnso_agent_submit(text,uuid,jsonb)
from public,anon,authenticated,service_role;

grant execute on function
  public.kinnso_agent_inbox(uuid),
  public.kinnso_agent_revoke(uuid,uuid),
  public.kinnso_agent_discard(uuid,uuid)
to authenticated;

grant execute on function
  public.kinnso_agent_issue(uuid,uuid,text,text,text),
  public.kinnso_agent_authorized(text),
  public.kinnso_agent_submit(text,uuid,jsonb)
to service_role;
