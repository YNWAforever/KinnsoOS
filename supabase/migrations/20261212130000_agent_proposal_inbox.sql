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
declare
  slug text; decoded text;
  -- PostgreSQL POSIX classes lack Unicode Mark. Coalesced runs of /\p{M}/u
  -- from Node Unicode 17.0, including non-BMP marks. Only allowed after the first character.
  marks constant text :=
    U&'\0300-\036F\0483-\0489\0591-\05BD\05BF\05C1\05C2\05C4\05C5\05C7\0610-\061A\064B-\065F\0670\06D6-\06DC' ||
    U&'\06DF-\06E4\06E7\06E8\06EA-\06ED\0711\0730-\074A\07A6-\07B0\07EB-\07F3\07FD\0816-\0819\081B-\0823' ||
    U&'\0825-\0827\0829-\082D\0859-\085B\0897-\089F\08CA-\08E1\08E3-\0903\093A-\093C\093E-\094F\0951-\0957' ||
    U&'\0962\0963\0981-\0983\09BC\09BE-\09C4\09C7\09C8\09CB-\09CD\09D7\09E2\09E3\09FE\0A01-\0A03\0A3C' ||
    U&'\0A3E-\0A42\0A47\0A48\0A4B-\0A4D\0A51\0A70\0A71\0A75\0A81-\0A83\0ABC\0ABE-\0AC5\0AC7-\0AC9\0ACB-\0ACD' ||
    U&'\0AE2\0AE3\0AFA-\0AFF\0B01-\0B03\0B3C\0B3E-\0B44\0B47\0B48\0B4B-\0B4D\0B55-\0B57\0B62\0B63\0B82' ||
    U&'\0BBE-\0BC2\0BC6-\0BC8\0BCA-\0BCD\0BD7\0C00-\0C04\0C3C\0C3E-\0C44\0C46-\0C48\0C4A-\0C4D\0C55\0C56' ||
    U&'\0C62\0C63\0C81-\0C83\0CBC\0CBE-\0CC4\0CC6-\0CC8\0CCA-\0CCD\0CD5\0CD6\0CE2\0CE3\0CF3\0D00-\0D03' ||
    U&'\0D3B\0D3C\0D3E-\0D44\0D46-\0D48\0D4A-\0D4D\0D57\0D62\0D63\0D81-\0D83\0DCA\0DCF-\0DD4\0DD6\0DD8-\0DDF' ||
    U&'\0DF2\0DF3\0E31\0E34-\0E3A\0E47-\0E4E\0EB1\0EB4-\0EBC\0EC8-\0ECE\0F18\0F19\0F35\0F37\0F39\0F3E\0F3F' ||
    U&'\0F71-\0F84\0F86\0F87\0F8D-\0F97\0F99-\0FBC\0FC6\102B-\103E\1056-\1059\105E-\1060\1062-\1064\1067-\106D' ||
    U&'\1071-\1074\1082-\108D\108F\109A-\109D\135D-\135F\1712-\1715\1732-\1734\1752\1753\1772\1773\17B4-\17D3' ||
    U&'\17DD\180B-\180D\180F\1885\1886\18A9\1920-\192B\1930-\193B\1A17-\1A1B\1A55-\1A5E\1A60-\1A7C\1A7F' ||
    U&'\1AB0-\1ADD\1AE0-\1AEB\1B00-\1B04\1B34-\1B44\1B6B-\1B73\1B80-\1B82\1BA1-\1BAD\1BE6-\1BF3\1C24-\1C37' ||
    U&'\1CD0-\1CD2\1CD4-\1CE8\1CED\1CF4\1CF7-\1CF9\1DC0-\1DFF\20D0-\20F0\2CEF-\2CF1\2D7F\2DE0-\2DFF\302A-\302F' ||
    U&'\3099\309A\A66F-\A672\A674-\A67D\A69E\A69F\A6F0\A6F1\A802\A806\A80B\A823-\A827\A82C\A880\A881' ||
    U&'\A8B4-\A8C5\A8E0-\A8F1\A8FF\A926-\A92D\A947-\A953\A980-\A983\A9B3-\A9C0\A9E5\AA29-\AA36\AA43\AA4C\AA4D' ||
    U&'\AA7B-\AA7D\AAB0\AAB2-\AAB4\AAB7\AAB8\AABE\AABF\AAC1\AAEB-\AAEF\AAF5\AAF6\ABE3-\ABEA\ABEC\ABED\FB1E' ||
    U&'\FE00-\FE0F\FE20-\FE2F\+0101FD\+0102E0\+010376-\+01037A\+010A01-\+010A03\+010A05\+010A06' ||
    U&'\+010A0C-\+010A0F\+010A38-\+010A3A\+010A3F\+010AE5\+010AE6\+010D24-\+010D27\+010D69-\+010D6D' ||
    U&'\+010EAB\+010EAC\+010EFA-\+010EFF\+010F46-\+010F50\+010F82-\+010F85\+011000-\+011002\+011038-\+011046' ||
    U&'\+011070\+011073\+011074\+01107F-\+011082\+0110B0-\+0110BA\+0110C2\+011100-\+011102\+011127-\+011134' ||
    U&'\+011145\+011146\+011173\+011180-\+011182\+0111B3-\+0111C0\+0111C9-\+0111CC\+0111CE\+0111CF' ||
    U&'\+01122C-\+011237\+01123E\+011241\+0112DF-\+0112EA\+011300-\+011303\+01133B\+01133C\+01133E-\+011344' ||
    U&'\+011347\+011348\+01134B-\+01134D\+011357\+011362\+011363\+011366-\+01136C\+011370-\+011374' ||
    U&'\+0113B8-\+0113C0\+0113C2\+0113C5\+0113C7-\+0113CA\+0113CC-\+0113D0\+0113D2\+0113E1\+0113E2' ||
    U&'\+011435-\+011446\+01145E\+0114B0-\+0114C3\+0115AF-\+0115B5\+0115B8-\+0115C0\+0115DC\+0115DD' ||
    U&'\+011630-\+011640\+0116AB-\+0116B7\+01171D-\+01172B\+01182C-\+01183A\+011930-\+011935\+011937\+011938' ||
    U&'\+01193B-\+01193E\+011940\+011942\+011943\+0119D1-\+0119D7\+0119DA-\+0119E0\+0119E4\+011A01-\+011A0A' ||
    U&'\+011A33-\+011A39\+011A3B-\+011A3E\+011A47\+011A51-\+011A5B\+011A8A-\+011A99\+011B60-\+011B67' ||
    U&'\+011C2F-\+011C36\+011C38-\+011C3F\+011C92-\+011CA7\+011CA9-\+011CB6\+011D31-\+011D36\+011D3A' ||
    U&'\+011D3C\+011D3D\+011D3F-\+011D45\+011D47\+011D8A-\+011D8E\+011D90\+011D91\+011D93-\+011D97' ||
    U&'\+011EF3-\+011EF6\+011F00\+011F01\+011F03\+011F34-\+011F3A\+011F3E-\+011F42\+011F5A\+013440' ||
    U&'\+013447-\+013455\+01611E-\+01612F\+016AF0-\+016AF4\+016B30-\+016B36\+016F4F\+016F51-\+016F87' ||
    U&'\+016F8F-\+016F92\+016FE4\+016FF0\+016FF1\+01BC9D\+01BC9E\+01CF00-\+01CF2D\+01CF30-\+01CF46' ||
    U&'\+01D165-\+01D169\+01D16D-\+01D172\+01D17B-\+01D182\+01D185-\+01D18B\+01D1AA-\+01D1AD\+01D242-\+01D244' ||
    U&'\+01DA00-\+01DA36\+01DA3B-\+01DA6C\+01DA75\+01DA84\+01DA9B-\+01DA9F\+01DAA1-\+01DAAF\+01E000-\+01E006' ||
    U&'\+01E008-\+01E018\+01E01B-\+01E021\+01E023\+01E024\+01E026-\+01E02A\+01E08F\+01E130-\+01E136\+01E2AE' ||
    U&'\+01E2EC-\+01E2EF\+01E4EC-\+01E4EF\+01E5EE\+01E5EF\+01E6E3\+01E6E6\+01E6EE\+01E6EF\+01E6F5' ||
    U&'\+01E8D0-\+01E8D6\+01E944-\+01E94A\+0E0100-\+0E01EF';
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
  -- Some locales also classify spacing marks as alphanumeric.
  return left(decoded,1) !~ ('[' || marks || ']')
    and decoded ~ ('^[[:alnum:]][[:alnum:]' || marks || '_.-]*$');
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
declare
  t timestamptz; issued uuid;
  -- Label-only Unicode 17.0 Cf, Zl and Zp. agent_inbox_text rejects Cc,
  -- and PostgreSQL UTF-8 cannot represent surrogate code points (Cs).
  invisible constant text :=
    U&'\00AD\0600-\0605\061C\06DD\070F\0890\0891\08E2\180E\200B-\200F\2028-\202E\2060-\2064\2066-\206F\FEFF' ||
    U&'\FFF9-\FFFB\+0110BD\+0110CD\+013430-\+01343F\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0001\+0E0020-\+0E007F';
begin
  if p_actor is null or p_session is null then raise exception 'unauthenticated'; end if;
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or p_kind is null or p_kind not in ('trip','guide')
    or not kinnso_internal.agent_inbox_text(to_jsonb(p_label),50)
    or p_label ~ ('[' || invisible || ']') then raise exception 'invalid_grant'; end if;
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
