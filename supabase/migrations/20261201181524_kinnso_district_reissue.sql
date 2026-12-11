-- A corrected edition retains its predecessor even if Operations suspended the
-- outing before scouting the correction. The publisher already holds the market
-- lock and rejects a stale draft before it sets published_at.
create function kinnso_internal.district_day_lineage() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.published_at is null and new.published_at is not null and new.predecessor is null then
    select d.id into new.predecessor from kinnso_internal.district_days d
    where d.market=new.market and d.published_at is not null and d.id<>new.id
    order by d.published_at desc,d.id limit 1;
  end if;
  return new;
end $$;
revoke all on function kinnso_internal.district_day_lineage() from public, anon, authenticated, service_role;
create trigger district_day_preserve_lineage before update of published_at on kinnso_internal.district_days
for each row execute function kinnso_internal.district_day_lineage();
