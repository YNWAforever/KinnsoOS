begin;

do $pilot$
declare
  city record;
  guide public.guides%rowtype;
  published constant timestamptz := '2026-12-15T00:00:00Z';
begin
  for city in
    select * from (values
      ('Hong Kong', 'hong-kong', 'Q8646', 'Asia/Hong_Kong', 1000,
       '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e'::uuid, 'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3'::uuid,
       '3af0653c-6581-5936-a774-9677579e1e4f'::uuid, 'Q2900726', 'Victoria Peak Garden'),
      ('Singapore', 'singapore', 'Q334', 'Asia/Singapore', 1001,
       '45561dec-59fc-4311-bf85-4e08eb1b0697', 'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e',
       '902c7717-af27-580d-b516-28d69efd2b18', 'Q17750009', 'Bayfront Bridge')
    ) as reviewed(name, slug, qid, zone, sort_order, destination_id, anchor_id,
                  attraction_id, attraction_qid, attraction_name)
  loop
    -- A conflict on either unique key is safe only if both identify the reviewed row.
    insert into public.destinations
      (id, slug, name, match_terms, status, sort_order, published_at, description, hero_image_url)
    values (city.destination_id, city.slug, city.name, array[city.name], 'published',
            city.sort_order, published, null, null)
    on conflict do nothing;

    if not exists (
      select from public.destinations d
      where d.id = city.destination_id and d.slug = city.slug and d.name = city.name
        and d.match_terms = array[city.name] and d.status = 'published'
        and d.sort_order = city.sort_order and d.published_at = published
        and d.description is null and d.hero_image_url is null
    ) then
      raise exception 'TRAVELLER_PILOT_CITY_CONFLICT' using detail = 'Destination ' || city.qid;
    end if;

    insert into public.places (id, destination_id, name, timezone, provider, provider_place_id, status)
    values (city.anchor_id, city.destination_id, city.name, city.zone, 'manual', 'wikidata:' || city.qid, 'active')
    on conflict do nothing;

    if not exists (
      select from public.places p
      where p.id = city.anchor_id and p.destination_id = city.destination_id
        and p.name = city.name and p.timezone = city.zone and p.status = 'active'
        and p.provider = 'manual' and p.provider_place_id = 'wikidata:' || city.qid
    ) then
      raise exception 'TRAVELLER_PILOT_CITY_CONFLICT' using detail = 'Anchor ' || city.qid;
    end if;

    -- Existing attractions retain their district and all curated metadata.
    insert into public.places (id, destination_id, name, timezone, provider, provider_place_id, status)
    values (city.attraction_id, city.destination_id, city.attraction_name, city.zone,
            'manual', 'wikidata:' || city.attraction_qid, 'active')
    on conflict do nothing;

    if not exists (
      select from public.places p
      where p.id = city.attraction_id and p.status = 'active'
        and p.provider = 'manual' and p.provider_place_id = 'wikidata:' || city.attraction_qid
    ) then
      raise exception 'TRAVELLER_PILOT_CITY_CONFLICT' using detail = 'Attraction ' || city.attraction_qid;
    end if;

    insert into public.kinnso_trip_destination_approvals (city_qid, place_id, destination_id)
    values (city.qid, city.anchor_id, city.destination_id)
    on conflict do nothing;

    if not exists (
      select from public.kinnso_trip_destination_approvals a
      where a.city_qid = city.qid and a.place_id = city.anchor_id and a.destination_id = city.destination_id
    ) then
      raise exception 'TRAVELLER_PILOT_CITY_CONFLICT' using detail = 'Approval ' || city.qid;
    end if;

    insert into public.kinnso_world_place_cities (place_id, place_qid, city_qid)
    values (city.attraction_id, city.attraction_qid, city.qid)
    on conflict do nothing;

    if not exists (
      select from public.kinnso_world_place_cities m
      where m.place_id = city.attraction_id and m.place_qid = city.attraction_qid and m.city_qid = city.qid
    ) then
      raise exception 'TRAVELLER_PILOT_CITY_CONFLICT' using detail = 'Membership ' || city.attraction_qid;
    end if;

    -- Use the live normalization and unique-match predicate without writing a guide.
    guide.status := 'published';
    guide.city := city.name;
    if public.destination_id(guide) is distinct from city.destination_id then
      raise exception 'TRAVELLER_PILOT_CITY_MATCH_AMBIGUOUS' using detail = city.qid;
    end if;
  end loop;
end $pilot$;

notify pgrst, 'reload schema';
commit;
