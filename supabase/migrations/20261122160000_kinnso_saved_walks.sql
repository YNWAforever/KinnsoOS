-- Saved walks follow a signed-in traveller between devices; progress and notes stay on the device.
create table if not exists kinnso_internal.walk_saves (
  user_id uuid not null,
  walk_id text not null check (walk_id ~ '^[a-z0-9-]{1,80}$'),
  saved_at timestamptz not null default clock_timestamp(),
  primary key (user_id, walk_id)
);
alter table kinnso_internal.walk_saves enable row level security;
revoke all on kinnso_internal.walk_saves from public, anon, authenticated, service_role;

create or replace function public.get_kinnso_saved_walks()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare actor_id_ uuid := auth.uid(); result jsonb;
begin
  if actor_id_ is null or not public.kinnso_session_valid() then raise exception 'unauthenticated'; end if;
  select coalesce(jsonb_agg(walk_id order by saved_at desc), '[]'::jsonb) into result
  from kinnso_internal.walk_saves where user_id = actor_id_;
  return jsonb_build_object('walkIds', result);
end $$;

create or replace function public.set_kinnso_saved_walk(p_walk_id text, p_saved boolean)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare actor_id_ uuid := auth.uid();
begin
  if actor_id_ is null or not public.kinnso_session_valid() then raise exception 'unauthenticated'; end if;
  if p_walk_id is null or p_walk_id !~ '^[a-z0-9-]{1,80}$' or p_saved is null then raise exception 'invalid_saved_walk'; end if;
  if p_saved then
    insert into kinnso_internal.walk_saves(user_id, walk_id) values (actor_id_, p_walk_id)
    on conflict (user_id, walk_id) do nothing;
  else
    delete from kinnso_internal.walk_saves where user_id = actor_id_ and walk_id = p_walk_id;
  end if;
  return jsonb_build_object('walkId', p_walk_id, 'saved', p_saved);
end $$;

revoke all on function public.get_kinnso_saved_walks() from public, anon, service_role;
revoke all on function public.set_kinnso_saved_walk(text, boolean) from public, anon, service_role;
grant execute on function public.get_kinnso_saved_walks() to authenticated;
grant execute on function public.set_kinnso_saved_walk(text, boolean) to authenticated;
notify pgrst, 'reload schema';
