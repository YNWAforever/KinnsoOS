begin;

-- One private bucket per account across sessions, tasks and server instances.
create table kinnso_internal.newsroom_ai_usage (
  actor_id uuid primary key references auth.users(id) on delete cascade,
  started_at timestamptz not null,
  attempts integer not null check (attempts between 1 and 30)
);
alter table kinnso_internal.newsroom_ai_usage enable row level security;
revoke all on kinnso_internal.newsroom_ai_usage from public, anon, authenticated, service_role;

-- p_actor binds the earlier server check to this session. It cannot select a
-- different bucket. Neither the window nor the ceiling is caller-controlled.
create function public.newsroom_ai_reserve(p_actor uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid := kinnso_internal.actor();
  at_time timestamptz := statement_timestamp();
begin
  if p_actor is distinct from actor or not exists (
    select from public.kinnso_ops_members m join auth.users u on u.id = m.user_id
    where m.user_id = actor and m.status = 'active' and u.deleted_at is null
      and not coalesce(u.is_anonymous, false)
      and (u.banned_until is null or u.banned_until <= at_time)
  ) then raise exception 'forbidden' using errcode = '42501'; end if;

  -- Hold the rollout flag through reservation. A missing or disabled flag denies access.
  perform from kinnso_internal.runtime_flags where flag = 'newsroom' and enabled for share;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  -- ON CONFLICT serializes concurrent reservations, including the first call.
  insert into kinnso_internal.newsroom_ai_usage as usage (actor_id, started_at, attempts)
    values (actor, at_time, 1)
    on conflict (actor_id) do update set
      started_at = case when usage.started_at <= at_time - interval '1 hour'
        then at_time else usage.started_at end,
      attempts = case when usage.started_at <= at_time - interval '1 hour'
        then 1 else usage.attempts + 1 end
    where usage.attempts < 30 or usage.started_at <= at_time - interval '1 hour';
  return found;
end $$;

revoke all on function public.newsroom_ai_reserve(uuid) from public, anon, authenticated, service_role;
grant execute on function public.newsroom_ai_reserve(uuid) to authenticated;

commit;
