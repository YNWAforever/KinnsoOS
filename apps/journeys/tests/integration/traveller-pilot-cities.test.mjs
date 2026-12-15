import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyTestTarget } from '../../scripts/verify-test-target.mjs';

const target = verifyTestTarget();
const filename = '20261216090000_kinnso_traveller_pilot_cities.sql';
const source = new URL(`../../../../supabase/migrations/${filename}`, import.meta.url);
const packaged = new URL(`../contracts/${filename}`, import.meta.url);

function migrationBody() {
  const sql = readFileSync(existsSync(packaged) ? packaged : source, 'utf8');
  const wrapper = /^\s*begin;\s*([\s\S]+?)\s*notify pgrst, 'reload schema';\s*commit;\s*$/i;
  const match = sql.match(wrapper);
  assert.ok(match, 'Expected one transaction with a final schema reload');
  return match[1];
}

function runFixture(body, expectedError) {
  const args = [
    ...(target.dockerHost ? ['--host', target.dockerHost] : []),
    'exec', '-i', target.identity.dbId, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-At',
  ];
  const input = `
    begin;
    delete from public.kinnso_trip_destination_approvals where city_qid in ('Q8646', 'Q334');
    delete from public.kinnso_world_place_cities where place_id in (
      '3af0653c-6581-5936-a774-9677579e1e4f', '902c7717-af27-580d-b516-28d69efd2b18');
    delete from public.places where id in (
      'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3', 'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e',
      '3af0653c-6581-5936-a774-9677579e1e4f', '902c7717-af27-580d-b516-28d69efd2b18');
    delete from public.destinations where id in (
      '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e', '45561dec-59fc-4311-bf85-4e08eb1b0697');
    ${body}
    rollback;
  `;
  const result = spawnSync('docker', args, { input, encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  const error = result.stderr.match(/^ERROR:\s+(.+)$/m)?.[1];
  if (expectedError) {
    // ON_ERROR_STOP disconnects with the transaction open, rolling back the fixture.
    assert.equal(result.status, 3, 'Expected a psql script error');
    assert.equal(error, expectedError);
  } else {
    assert.equal(result.status, 0, error);
    assert.match(result.stdout.trim(), /ROLLBACK$/);
  }
}

const reviewed = `
  create temp table reviewed as
  select * from (values
    ('Hong Kong', 'hong-kong', 'Q8646', 'Asia/Hong_Kong', 1000,
     '0ea80b87-4ee3-4db7-bb09-8fca93ac1e1e'::uuid, 'bd48e2c9-155f-4b7c-bc5d-25ca1af872b3'::uuid,
     '3af0653c-6581-5936-a774-9677579e1e4f'::uuid, 'Q2900726', 'Victoria Peak Garden'),
    ('Singapore', 'singapore', 'Q334', 'Asia/Singapore', 1001,
     '45561dec-59fc-4311-bf85-4e08eb1b0697', 'f3fb3dc1-9957-4435-bc38-0a5b596cdb6e',
     '902c7717-af27-580d-b516-28d69efd2b18', 'Q17750009', 'Bayfront Bridge')
  ) as city(name, slug, qid, zone, rank, destination, anchor, attraction, place_qid, place_name);
`;

const checkMappings = `
  do $check$
  begin
    if (select count(*) from reviewed r
        join public.destinations d on d.id = r.destination and d.slug = r.slug and d.name = r.name
          and d.match_terms = array[r.name] and d.sort_order = r.rank and d.status = 'published'
          and d.published_at = '2026-12-15T00:00:00Z' and d.description is null and d.hero_image_url is null
        join public.places a on a.id = r.anchor and a.destination_id = r.destination
          and a.name = r.name and a.timezone = r.zone and a.status = 'active'
          and a.provider = 'manual' and a.provider_place_id = 'wikidata:' || r.qid
        join public.kinnso_trip_destination_approvals p on p.city_qid = r.qid
          and p.place_id = r.anchor and p.destination_id = r.destination
        join public.kinnso_world_place_cities m on m.place_id = r.attraction
          and m.place_qid = r.place_qid and m.city_qid = r.qid) <> 2 then
      raise exception 'Missing or incorrect reviewed mapping';
    end if;
  end $check$;
`;

test('migrates reviewed city mappings and preserves pre-existing district associations', () => {
  runFixture(`
    ${reviewed}
    create temp table district as
      select gen_random_uuid() as id;
    insert into public.destinations(id, slug, name, status, published_at)
      select id, 'district-' || id, 'Fixture District', 'published', now() from district;
    insert into public.places(id, destination_id, name, timezone, provider, provider_place_id, status)
      select r.attraction, d.id, 'District ' || r.place_name, r.zone, 'manual', 'wikidata:' || r.place_qid, 'active'
      from reviewed r cross join district d;
    create temp table old_district as select * from public.destinations where id in (select id from district);
    create temp table old_places as select * from public.places where id in (select attraction from reviewed);

    ${migrationBody()}
    ${checkMappings}
    do $check$
    declare author_id uuid := gen_random_uuid();
    begin
      if exists (table old_district except table public.destinations)
         or exists (table old_places except table public.places) then
        raise exception 'District or its attraction rows changed';
      end if;

      insert into auth.users(id, raw_app_meta_data, raw_user_meta_data) values (author_id, '{}', '{}');
      insert into public.guides(creator_id, creator_handle, creator_name, slug, title, summary, city, status, published_at)
        select author_id, 'fixture', 'Fixture', r.slug || '-' || author_id, 'City guide', 'Fixture',
          r.name, 'published', now() from reviewed r;
      if (select count(*) from public.guides g join reviewed r on g.city = r.name
          where g.creator_id = author_id and public.destination_id(g) = r.destination) <> 2 then
        raise exception 'Published guides did not resolve to the reviewed cities';
      end if;
    end $check$;
  `);
});

test('aborts migration when a second published destination matches Hong Kong', () => {
  runFixture(`
    insert into public.destinations(slug, name, status, published_at)
      values ('duplicate-' || gen_random_uuid(), 'Hong Kong', 'published', now());
    ${migrationBody()}
  `, 'TRAVELLER_PILOT_CITY_MATCH_AMBIGUOUS');
});

test('seeds both missing attractions and accepts an exact replay', () => {
  const migration = migrationBody();
  runFixture(`
    ${reviewed}
    ${migration}
    ${checkMappings}
    do $check$
    begin
      if (select count(*) from reviewed r join public.places p on p.id = r.attraction
          where p.destination_id = r.destination and p.name = r.place_name
            and p.timezone = r.zone and p.status = 'active'
            and p.provider = 'manual' and p.provider_place_id = 'wikidata:' || r.place_qid) <> 2 then
        raise exception 'Missing or incorrect reviewed attractions';
      end if;
    end $check$;
    ${migration}
    ${checkMappings}
  `);
});

test('aborts when a published match term also resolves to Singapore', () => {
  runFixture(`
    insert into public.destinations(slug, name, match_terms, status, published_at)
      values ('duplicate-' || gen_random_uuid(), 'Fixture', array['SINGAPORE'], 'published', now());
    ${migrationBody()}
  `, 'TRAVELLER_PILOT_CITY_MATCH_AMBIGUOUS');
});

function rejectConflict(label, setup) {
  test(`rejects ${label}`, () => {
    const migration = migrationBody();
    runFixture(`${setup(migration)}\n${migration}`, 'TRAVELLER_PILOT_CITY_CONFLICT');
  });
}

rejectConflict('a conflicting destination slug', () => `
  insert into public.destinations(slug, name) values ('hong-kong', 'Unrelated');
`);

rejectConflict('a conflicting anchor identity', () => `
  insert into public.places(name, timezone, provider_place_id)
    values ('Unrelated', 'Asia/Singapore', 'wikidata:Q334');
`);

rejectConflict('an inactive attraction', migration => `
  ${migration}
  update public.places set status = 'hidden' where provider_place_id = 'wikidata:Q2900726';
`);

rejectConflict('an approval under another city', migration => `
  ${migration}
  update public.kinnso_trip_destination_approvals set city_qid = 'Q1' where city_qid = 'Q334';
`);

rejectConflict('a conflicting attraction membership', migration => `
  ${migration}
  update public.kinnso_world_place_cities set city_qid = 'Q1' where place_qid = 'Q17750009';
`);
