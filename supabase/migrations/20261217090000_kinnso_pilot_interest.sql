create table kinnso_internal.pilot_interest (
  user_id uuid primary key references auth.users(id) on delete cascade,
  status text not null check (status in ('interested', 'withdrawn')),
  revision bigint not null check (revision > 0),
  chosen_language text check (chosen_language in ('en', 'zh-HK')),
  notice_version text check (notice_version <> '' and notice_version !~ '^[[:space:]]|[[:space:]]$'),
  notice_digest text check (notice_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'interested' and chosen_language is not null and notice_version is not null and notice_digest is not null)
    or (status = 'withdrawn' and chosen_language is null and notice_version is null and notice_digest is null)
  )
);

alter table kinnso_internal.pilot_interest enable row level security;
revoke all on kinnso_internal.pilot_interest from public, anon, authenticated, service_role;

create function public.get_kinnso_pilot_interest(p_actor uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  interest kinnso_internal.pilot_interest%rowtype;
begin
  select interest_row.* into interest
  from auth.users as account
  left join kinnso_internal.pilot_interest as interest_row on interest_row.user_id = account.id
  where account.id = p_actor;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  return jsonb_build_object(
    'status', coalesce(interest.status, 'none'), 'revision', coalesce(interest.revision, 0),
    'chosenLanguage', interest.chosen_language, 'noticeVersion', interest.notice_version,
    'noticeDigest', interest.notice_digest, 'updatedAt', interest.updated_at
  );
end;
$$;

create function public.apply_kinnso_pilot_interest(
  p_actor uuid, p_action text, p_expected_revision bigint, p_language text default null,
  p_notice_version text default null, p_notice_digest text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  interest kinnso_internal.pilot_interest%rowtype;
begin
  -- Lock the account even before its first opt-in, so revision zero has one winner.
  perform 1 from auth.users where id = p_actor for no key update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('join', 'updateLanguage', 'withdraw') then
    raise exception 'invalid_interest_action';
  end if;

  select * into interest from kinnso_internal.pilot_interest where user_id = p_actor;
  if p_expected_revision is distinct from coalesce(interest.revision, 0) then
    raise exception 'revision_conflict';
  end if;

  if p_action = 'withdraw' then
    if interest.status is null then raise exception 'invalid_interest_action'; end if;
    if interest.status = 'interested' then
      update kinnso_internal.pilot_interest
      set status = 'withdrawn', revision = revision + 1, chosen_language = null,
          notice_version = null, notice_digest = null, updated_at = clock_timestamp()
      where user_id = p_actor;
    end if;
  else
    if p_language is null or p_language not in ('en', 'zh-HK') then
      raise exception 'invalid_language';
    end if;
    if p_notice_version is null or p_notice_version = ''
       or p_notice_version ~ '^[[:space:]]|[[:space:]]$'
       or p_notice_digest is null or p_notice_digest !~ '^[0-9a-f]{64}$' then
      raise exception 'invalid_notice';
    end if;
    if p_action = 'updateLanguage' then
      if interest.status is distinct from 'interested' then
        raise exception 'invalid_interest_action';
      end if;
      if interest.notice_version <> p_notice_version or interest.notice_digest <> p_notice_digest then
        raise exception 'notice_changed';
      end if;
    end if;

    insert into kinnso_internal.pilot_interest as interest_row
      (user_id, status, revision, chosen_language, notice_version, notice_digest)
    values (p_actor, 'interested', 1, p_language, p_notice_version, p_notice_digest)
    on conflict (user_id) do update
    set status = excluded.status, revision = interest_row.revision + 1,
        chosen_language = excluded.chosen_language, notice_version = excluded.notice_version,
        notice_digest = excluded.notice_digest, updated_at = clock_timestamp();
  end if;
  return public.get_kinnso_pilot_interest(p_actor);
end;
$$;

create function public.get_kinnso_ops_pilot_interest(
  p_actor uuid, p_notice_version text, p_notice_digest text, p_language text default null,
  p_limit integer default 25, p_offset integer default 0
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  page_size integer := least(p_limit, 50);
begin
  if not exists (
    select 1
    from public.kinnso_ops_members as member
    join auth.users as account on account.id = member.user_id
    where member.user_id = p_actor and member.status = 'active'
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_notice_version is null or p_notice_version = ''
     or p_notice_version ~ '^[[:space:]]|[[:space:]]$'
     or p_notice_digest is null or p_notice_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_notice';
  end if;
  if p_language is not null and p_language not in ('en', 'zh-HK') then
    raise exception 'invalid_language';
  end if;
  if p_limit is null or p_limit < 1 or p_offset is null or p_offset < 0 then
    raise exception 'invalid_interest_action';
  end if;

  return (
    with matching as (
      select user_id, chosen_language, notice_version, updated_at
      from kinnso_internal.pilot_interest
      where status = 'interested' and notice_version = p_notice_version
        and notice_digest = p_notice_digest
        and (p_language is null or chosen_language = p_language)
    ), page as (
      select * from matching order by updated_at desc, user_id limit page_size offset p_offset
    ), totals as (
      select count(*) as total from matching
    )
    select jsonb_build_object(
      'total', totals.total,
      'nextOffset', case when p_offset::bigint + page_size < totals.total then p_offset::bigint + page_size end,
      'rows', coalesce((
        select jsonb_agg(jsonb_build_object(
          'userId', page.user_id, 'email', users.email, 'chosenLanguage', page.chosen_language,
          'noticeVersion', page.notice_version, 'updatedAt', page.updated_at
        ) order by page.updated_at desc, page.user_id)
        from page join auth.users as users on users.id = page.user_id
      ), '[]'::jsonb)
    ) from totals
  );
end;
$$;

revoke all on function public.get_kinnso_pilot_interest(uuid) from public, anon, authenticated, service_role;
revoke all on function public.apply_kinnso_pilot_interest(uuid, text, bigint, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.get_kinnso_ops_pilot_interest(uuid, text, text, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.get_kinnso_pilot_interest(uuid) to service_role;
grant execute on function public.apply_kinnso_pilot_interest(uuid, text, bigint, text, text, text) to service_role;
grant execute on function public.get_kinnso_ops_pilot_interest(uuid, text, text, text, integer, integer) to service_role;
