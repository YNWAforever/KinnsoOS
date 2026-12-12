-- Private, single-use destination. The receipt lives on the grant so discarding
-- its contents cannot free the code or allow a lost response to restore data.
insert into kinnso_internal.runtime_flags(flag,enabled) values ('sme_owner_handoff',false)
  on conflict(flag) do nothing;

create table kinnso_internal.sme_handoffs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  merchant_id uuid not null references public.merchant_profiles(id) on delete cascade,
  branch_id uuid references kinnso_internal.merchant_branches(id) on delete cascade,
  company_name text not null,
  profile_version timestamptz not null,
  branch_name text,
  branch_version text,
  code_digest text not null unique check (code_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null,
  expires_at timestamptz not null check (expires_at=created_at+interval '15 minutes'),
  revoked_at timestamptz,
  receipt_id uuid unique,
  used_at timestamptz,
  snapshot_digest bytea,
  snapshot jsonb,
  reviewed_at timestamptz,
  check ((branch_id is null)=(branch_name is null) and (branch_id is null)=(branch_version is null)),
  check ((receipt_id is null)=(used_at is null) and (receipt_id is null)=(snapshot_digest is null)),
  check (receipt_id is not null or snapshot is null),
  check (reviewed_at is null or snapshot is not null)
);
create index sme_handoffs_history on kinnso_internal.sme_handoffs(owner_id,created_at desc);
create index sme_handoffs_snapshot_expiry on kinnso_internal.sme_handoffs(used_at,id) where snapshot is not null;
create index sme_handoffs_code_expiry on kinnso_internal.sme_handoffs(created_at,id) where snapshot is null;
alter table kinnso_internal.sme_handoffs enable row level security;
revoke all on kinnso_internal.sme_handoffs from public,anon,authenticated,service_role;

create function kinnso_internal.sme_handoff_text(v jsonb, n int, multiline boolean default false, allow_empty boolean default false)
returns boolean language plpgsql immutable set search_path='' as $$
declare
  s text := v#>>'{}';
  spaces constant text := U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\202F\205F\3000';
  hidden constant text :=
    U&'\0001-\001F\007F-\009F\00AD\034F\0600-\0605\061C\06DD\070F\0890\0891\08E2\115F\1160\17B4\17B5' ||
    U&'\180B-\180F\200B-\200F\2028-\202E\2060-\206F\3164\FE00-\FE0F\FEFF\FFA0\FFF0-\FFFB' ||
    U&'\+0110BD\+0110CD\+013430-\+01343F\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0000-\+0E0FFF';
begin
  if jsonb_typeof(v) is distinct from 'string' or char_length(s)>n or (not allow_empty and s='')
    or s<>btrim(s,spaces||E'\n') then return false; end if;
  if multiline then s:=replace(s,E'\n',''); end if;
  return s !~ ('['||hidden||']');
end $$;

create function kinnso_internal.sme_handoff_valid(v jsonb, local_day date)
returns boolean language plpgsql immutable set search_path='' as $$
declare
  fields constant text[] := array['businessName','market','locationName','address','district','industry','offer'];
  offer_fields constant text[] := array['title','details','terms','priceAmount','currency','validFrom','validUntil','revision'];
  o jsonb := v->'offer';
begin
  if jsonb_typeof(v) is distinct from 'object' then return false; end if;
  if not (v ?& fields) or v-fields<>'{}'::jsonb or v->'market' not in ('"hk"'::jsonb,'"tw"'::jsonb)
    or not kinnso_internal.sme_handoff_text(v->'businessName',200)
    or not kinnso_internal.sme_handoff_text(v->'locationName',200)
    or (v->'address'<>'null'::jsonb and not kinnso_internal.sme_handoff_text(v->'address',500))
    or (v->'district'<>'null'::jsonb and not kinnso_internal.sme_handoff_text(v->'district',120))
    or (v->'industry'<>'null'::jsonb and not kinnso_internal.sme_handoff_text(v->'industry',120))
    then return false; end if;
  if o='null'::jsonb then return true; end if;
  if jsonb_typeof(o) is distinct from 'object' then return false; end if;
  if not (o ?& offer_fields) or o-offer_fields<>'{}'::jsonb
    or not kinnso_internal.sme_handoff_text(o->'title',200)
    or not kinnso_internal.sme_handoff_text(o->'details',10000,true)
    or not kinnso_internal.sme_handoff_text(o->'terms',10000,true,true)
    or jsonb_typeof(o->'revision')<>'number' or (o->>'revision') !~ '^[1-9][0-9]{0,15}$'
    or (o->>'validFrom') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (o->>'validUntil') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or o->'validFrom'='null'::jsonb or o->'validUntil'='null'::jsonb then return false; end if;
  if o->'priceAmount'='null'::jsonb then
    if o->'currency'<>'null'::jsonb then return false; end if;
  elsif jsonb_typeof(o->'priceAmount')<>'string' or (o->>'priceAmount') !~ '^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$'
    or (o->>'currency') is distinct from (case when v->>'market'='hk' then 'HKD' else 'TWD' end)
    then return false; end if;
  return (o->>'revision')::bigint<=9007199254740991
    and local_day between (o->>'validFrom')::date and (o->>'validUntil')::date;
exception when invalid_datetime_format or datetime_field_overflow then return false;
end $$;

-- A merchant membership alone is insufficient. Lock the current owner and
-- destination before accessing any private rows. Branches have no updated_at,
-- so bind their row version only for the short-lived transfer.
create function kinnso_internal.sme_handoff_destination(p_actor uuid,p_merchant uuid,p_branch uuid)
returns table(company text,profile_stamp timestamptz,branch_label text,branch_stamp text)
language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('sme-handoff:'||p_actor::text,0));
  perform from auth.users u where u.id=p_actor and not coalesce(u.is_anonymous,false)
    and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share;
  if not found then raise exception 'forbidden'; end if;
  select m.company_name,m.updated_at into company,profile_stamp from public.merchant_profiles m
    where m.id=p_merchant and m.user_id=p_actor and m.status='active' for share;
  if not found then raise exception 'forbidden'; end if;
  if p_branch is not null then
    select b.name,b.xmin::text into branch_label,branch_stamp from kinnso_internal.merchant_branches b
      where b.id=p_branch and b.merchant_id=p_merchant and b.active for share;
    if not found then raise exception 'forbidden'; end if;
  end if;
  return next;
end $$;

create function kinnso_internal.sme_handoff_enabled() returns void
language plpgsql set search_path='' as $$
begin
  perform from kinnso_internal.runtime_flags where flag='sme_owner_handoff' and enabled for share;
  if not found then raise exception 'sme_disabled'; end if;
end $$;

-- Sweep bounded, oldest-first batches on successful bridge use. No caller
-- chooses the scope or sees a count. Never wait for another operation's rows.
create function kinnso_internal.sme_handoff_prune(t timestamptz)
returns void language sql set search_path='' as $$
  with expired as materialized (
    select id from kinnso_internal.sme_handoffs
    where snapshot is not null and used_at<=t-interval '30 days'
    order by used_at,id limit 32 for update skip locked
  )
  delete from kinnso_internal.sme_handoffs h using expired where h.id=expired.id;
  with expired as materialized (
    select id from kinnso_internal.sme_handoffs
    where snapshot is null and created_at<=t-interval '24 hours'
    order by created_at,id limit 32 for update skip locked
  )
  delete from kinnso_internal.sme_handoffs h using expired where h.id=expired.id;
$$;

-- Called under the owner's lock before either kind of new intake. Only
-- reclaim inaccessible references under quota pressure. As with discard,
-- keep the digest and receipt so a retry cannot recreate erased content.
create function kinnso_internal.sme_handoff_capacity(p_actor uuid,t timestamptz)
returns void language plpgsql set search_path='' as $$
declare retained int; retired int;
begin
  select count(*) into retained from kinnso_internal.sme_handoffs
    where owner_id=p_actor and snapshot is not null and used_at>t-interval '30 days';
  if retained<20 then return; end if;
  update kinnso_internal.sme_handoffs h set snapshot=null,reviewed_at=null
    where h.owner_id=p_actor and h.snapshot is not null and h.used_at>t-interval '30 days'
      and not exists (
        select from public.merchant_profiles m
        where m.id=h.merchant_id and m.user_id=p_actor and m.status='active'
          and (h.branch_id is null or exists (
            select from kinnso_internal.merchant_branches b
            where b.id=h.branch_id and b.merchant_id=m.id and b.active
          ))
      );
  get diagnostics retired = row_count;
  if retained-retired>=20 then raise exception 'sme_limit'; end if;
end $$;

create function public.kinnso_sme_issue(p_actor uuid,p_session uuid,p_merchant uuid,p_branch uuid,p_digest text)
returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare dest record; t timestamptz; issued uuid;
begin
  perform kinnso_internal.sme_handoff_enabled();
  select * into dest from kinnso_internal.sme_handoff_destination(p_actor,p_merchant,p_branch);
  perform from auth.sessions where id=p_session and user_id=p_actor
    and (not_after is null or not_after>clock_timestamp()) for share;
  if not found then raise exception 'unauthenticated'; end if;
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$'
    or not kinnso_internal.sme_handoff_text(to_jsonb(dest.company),200)
    or (p_branch is not null and not kinnso_internal.sme_handoff_text(to_jsonb(dest.branch_label),120))
    then raise exception 'invalid_destination'; end if;

  t:=clock_timestamp();
  perform kinnso_internal.sme_handoff_prune(t);
  -- Only currently usable destinations occupy an active slot. Every issue
  -- still counts toward the rolling daily limit, including invalidated ones.
  if (select count(*) from kinnso_internal.sme_handoffs h
      join public.merchant_profiles m on m.id=h.merchant_id and m.user_id=h.owner_id and m.status='active'
      where h.owner_id=p_actor and h.revoked_at is null and h.used_at is null and h.expires_at>t
        and h.company_name=m.company_name and h.profile_version=m.updated_at
        and (h.branch_id is null or exists (
          select from kinnso_internal.merchant_branches b
          where b.id=h.branch_id and b.merchant_id=h.merchant_id and b.active
            and b.name=h.branch_name and b.xmin::text=h.branch_version
        )))>=3
    or (select count(*) from kinnso_internal.sme_handoffs where owner_id=p_actor
      and created_at>t-interval '24 hours')>=10
    then raise exception 'sme_limit'; end if;
  perform kinnso_internal.sme_handoff_capacity(p_actor,t);
  insert into kinnso_internal.sme_handoffs(owner_id,merchant_id,branch_id,company_name,profile_version,
    branch_name,branch_version,code_digest,created_at,expires_at)
    values(p_actor,p_merchant,p_branch,dest.company,dest.profile_stamp,dest.branch_label,dest.branch_stamp,
      p_digest,t,t+interval '15 minutes') returning id into issued;
  return jsonb_build_object('id',issued,'expiresAt',t+interval '15 minutes');
end $$;

-- Re-read under lock after resolving the opaque digest. A matching retry must
-- pass exactly the same gate, authorization, revocation and expiry checks.
create function kinnso_internal.sme_handoff_locked(p_digest text)
returns kinnso_internal.sme_handoffs language plpgsql set search_path='' as $$
declare h kinnso_internal.sme_handoffs; dest record; initial record;
begin
  perform kinnso_internal.sme_handoff_enabled();
  select id,owner_id,merchant_id,branch_id into initial
    from kinnso_internal.sme_handoffs where code_digest=p_digest;
  if not found then raise exception 'forbidden'; end if;
  select * into dest from kinnso_internal.sme_handoff_destination(initial.owner_id,initial.merchant_id,initial.branch_id);
  perform kinnso_internal.sme_handoff_prune(clock_timestamp());
  select * into h from kinnso_internal.sme_handoffs where id=initial.id and code_digest=p_digest
    and owner_id=initial.owner_id and merchant_id=initial.merchant_id
    and branch_id is not distinct from initial.branch_id for update;
  if not found or h.revoked_at is not null or h.expires_at<=clock_timestamp()
    or h.company_name is distinct from dest.company or h.profile_version is distinct from dest.profile_stamp
    or h.branch_name is distinct from dest.branch_label or h.branch_version is distinct from dest.branch_stamp
    then raise exception 'forbidden'; end if;
  return h;
end $$;

create function public.kinnso_sme_preview(p_digest text) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare h kinnso_internal.sme_handoffs;
begin
  h:=kinnso_internal.sme_handoff_locked(p_digest);
  -- Reverification is allowed during the retry window. Only an identical
  -- snapshot can replay, and the preview never returns a receipt or its state.
  return jsonb_build_object('recipient',h.company_name,'branch',h.branch_name,'expiresAt',h.expires_at);
end $$;

create function public.kinnso_sme_deliver(p_digest text,p_snapshot jsonb) returns uuid
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare h kinnso_internal.sme_handoffs; fingerprint bytea; receipt uuid; t timestamptz;
begin
  h:=kinnso_internal.sme_handoff_locked(p_digest);
  if p_snapshot is null or octet_length(p_snapshot::text)>65536 then raise exception 'invalid_snapshot'; end if;
  fingerprint:=sha256(convert_to(p_snapshot::text,'UTF8'));
  if h.used_at is not null then
    if h.snapshot_digest<>fingerprint then raise exception 'idempotency_conflict'; end if;
    return h.receipt_id;
  end if;
  t:=clock_timestamp();
  if not coalesce(kinnso_internal.sme_handoff_valid(p_snapshot,(t at time zone 'Asia/Hong_Kong')::date),false)
    then raise exception 'invalid_snapshot'; end if;
  perform kinnso_internal.sme_handoff_capacity(h.owner_id,t);
  receipt:=gen_random_uuid();
  update kinnso_internal.sme_handoffs set used_at=t,receipt_id=receipt,snapshot=p_snapshot,snapshot_digest=fingerprint
    where id=h.id;
  return receipt;
end $$;

-- Only the authenticated cookie client can read and manage its own references.
-- These controls remain available even when new transfers are disabled.
create function public.kinnso_sme_inbox(p_actor uuid,p_merchant uuid) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare dest record; result jsonb; t timestamptz;
begin
  if kinnso_internal.actor() is distinct from p_actor then raise exception 'forbidden'; end if;
  select * into dest from kinnso_internal.sme_handoff_destination(p_actor,p_merchant,null);
  t:=clock_timestamp();
  perform kinnso_internal.sme_handoff_prune(t);
  with branches as (
    select id,name,xmin::text as stamp from kinnso_internal.merchant_branches
    where merchant_id=p_merchant and active for share
  ), owned as (
    select h.* from kinnso_internal.sme_handoffs h where h.owner_id=p_actor and h.merchant_id=p_merchant
      and (h.branch_id is null or exists(select from branches b where b.id=h.branch_id))
  )
  select jsonb_build_object('actorId',p_actor,'merchantId',p_merchant,'companyName',dest.company,
    'enabled',exists(select from kinnso_internal.runtime_flags where flag='sme_owner_handoff' and enabled),
    'branches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name,b.id)
      from branches b),'[]'::jsonb),
    'codes',coalesce((select jsonb_agg(c order by c."createdAt" desc,c.id) from (
      select id,branch_id as "branchId",branch_name as "branchName",created_at as "createdAt",
        expires_at as "expiresAt",revoked_at as "revokedAt",used_at as "usedAt"
      from owned h where h.created_at>t-interval '24 hours'
        -- Keep history, but never present a stale destination as copyable.
        and (h.revoked_at is not null or h.used_at is not null or (
          h.company_name=dest.company and h.profile_version=dest.profile_stamp
          and (h.branch_id is null or exists (
            select from branches b where b.id=h.branch_id and b.name=h.branch_name and b.stamp=h.branch_version
          ))
        ))
    ) c),'[]'::jsonb),
    'receipts',coalesce((select jsonb_agg(r order by r."receivedAt" desc,r.id) from (
      select receipt_id as id,branch_id as "branchId",branch_name as "branchName",used_at as "receivedAt",
        reviewed_at as "reviewedAt",snapshot
      from owned where snapshot is not null and used_at>t-interval '30 days'
    ) r),'[]'::jsonb)) into result;
  return result;
end $$;

create function public.kinnso_sme_manage(p_actor uuid,p_merchant uuid,p_action text,p_id uuid) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare h kinnso_internal.sme_handoffs;
begin
  if kinnso_internal.actor() is distinct from p_actor then raise exception 'forbidden'; end if;
  perform from kinnso_internal.sme_handoff_destination(p_actor,p_merchant,null);
  select * into h from kinnso_internal.sme_handoffs
    where owner_id=p_actor and merchant_id=p_merchant and (
      (p_action='revoke' and id=p_id)
      or (p_action in ('discard','review') and receipt_id=p_id)) for update;
  if not found then raise exception 'forbidden'; end if;
  if h.branch_id is not null then
    perform from kinnso_internal.merchant_branches where id=h.branch_id and merchant_id=p_merchant and active for share;
    if not found then raise exception 'forbidden'; end if;
  end if;
  if p_action='revoke' then
    update kinnso_internal.sme_handoffs set revoked_at=coalesce(revoked_at,clock_timestamp()) where id=h.id;
  elsif p_action='discard' then
    update kinnso_internal.sme_handoffs set snapshot=null,reviewed_at=null where id=h.id;
  else
    if h.snapshot is null or h.used_at<=clock_timestamp()-interval '30 days' then raise exception 'forbidden'; end if;
    update kinnso_internal.sme_handoffs set reviewed_at=coalesce(reviewed_at,clock_timestamp()) where id=h.id;
  end if;
  perform kinnso_internal.sme_handoff_prune(clock_timestamp());
  return jsonb_build_object('id',p_id);
end $$;

revoke all on function
  kinnso_internal.sme_handoff_text(jsonb,int,boolean,boolean),
  kinnso_internal.sme_handoff_valid(jsonb,date),
  kinnso_internal.sme_handoff_destination(uuid,uuid,uuid),
  kinnso_internal.sme_handoff_enabled(),
  kinnso_internal.sme_handoff_locked(text),
  kinnso_internal.sme_handoff_prune(timestamptz),
  kinnso_internal.sme_handoff_capacity(uuid,timestamptz),
  public.kinnso_sme_issue(uuid,uuid,uuid,uuid,text),
  public.kinnso_sme_preview(text),
  public.kinnso_sme_deliver(text,jsonb),
  public.kinnso_sme_inbox(uuid,uuid),
  public.kinnso_sme_manage(uuid,uuid,text,uuid)
from public,anon,authenticated,service_role;

grant execute on function
  public.kinnso_sme_inbox(uuid,uuid),
  public.kinnso_sme_manage(uuid,uuid,text,uuid)
to authenticated;

grant execute on function
  public.kinnso_sme_issue(uuid,uuid,uuid,uuid,text),
  public.kinnso_sme_preview(text),
  public.kinnso_sme_deliver(text,jsonb)
to service_role;
