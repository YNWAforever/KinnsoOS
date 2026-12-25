begin;

create or replace function public.list_public_availability(p_experience_id uuid)
returns table (id uuid, date date, remaining integer)
language sql
stable
security definer
set search_path = ''
as $$
  select availability.id, availability.date,
    greatest(
      0,
      availability.capacity
        - availability.booked_count
        - kinnso_internal.availability_held_qty(availability.id, clock_timestamp(), null)::integer
    ) as remaining
  from public.experience_availability as availability
  where availability.experience_id = p_experience_id
    and availability.status = 'open'
    and availability.date >= current_date
    and app_private.experience_is_bookable(availability.experience_id)
  order by availability.date, availability.id;
$$;

revoke all on function public.list_public_availability(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.list_public_availability(uuid)
  to anon, authenticated;

notify pgrst, 'reload schema';

commit;
