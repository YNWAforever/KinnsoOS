-- Archive seeded public demo content (owner-approved 2026-11-13).
--
-- What this does:
--   1. Unpublishes the 8 seeded editorial guides (status published -> draft).
--      The rows, text, covers, attestations and original published_at are kept.
--   2. Clears public_profile on the 6 fictional/test creator personas so the
--      creator directory stops presenting them as real people.
--   3. Leaves KinnsoOS Editorial public (a real editorial identity) and every
--      other private row untouched. Nothing is deleted.
--
-- Why: the public catalogue was seeded demo content. The redesigned home must
-- show an honest empty state until real creators publish real guides.
--
-- Restore (owner-approved reversal):
--   update public.guides set status = 'published'
--    where id in (
--      '06ec038d-3d2d-d72f-051e-615f591fe21c','1ce845e3-0880-2f56-a3b2-70f2e544ab21',
--      '30d760a5-1ee5-3416-b122-dd9edc7012d7','3338bfb4-a19f-8029-392a-b1a34fe58175',
--      '70abfc90-1e00-264f-352e-735c23fd885e','7559c30e-083f-5db5-d9c8-3d68cb242ce9',
--      'e1c2820d-25e5-9795-54b5-637be546e04a','e958953e-94b4-b754-67be-2b13526783fc');
--   update public.creators c
--      set public_profile = public.creator_public_profile_json(d.final)
--     from public.creator_dna d
--    where d.creator_id = c.id and d.status = 'published' and d.final is not null
--      and c.id in (
--        'e355a2b0-ec94-4123-b732-9f9f451d946c','10180dc0-485d-4246-a7e5-bfdee9132d63',
--        '19094b01-0391-35ad-ff48-967a414d32c0','2e2dff32-09c2-444d-90f4-20dc4c38e781',
--        '66d3dbae-67cd-7df9-383f-1aa29edad689','8671b8cf-cc59-6b79-48f8-51c463a7eafe');
--
-- Run only with the production SQL wrapper after the redesign is promoted.

begin;

do $precheck$
declare
  n integer;
begin
  select count(*) into n from public.guides where status = 'published';
  if n <> 8 then
    raise exception 'ARCHIVE_ABORT: expected 8 published guides, found %', n;
  end if;

  if exists (
    select 1 from public.guides
    where status = 'published'
      and id not in (
        '06ec038d-3d2d-d72f-051e-615f591fe21c','1ce845e3-0880-2f56-a3b2-70f2e544ab21',
        '30d760a5-1ee5-3416-b122-dd9edc7012d7','3338bfb4-a19f-8029-392a-b1a34fe58175',
        '70abfc90-1e00-264f-352e-735c23fd885e','7559c30e-083f-5db5-d9c8-3d68cb242ce9',
        'e1c2820d-25e5-9795-54b5-637be546e04a','e958953e-94b4-b754-67be-2b13526783fc')
  ) then
    raise exception 'ARCHIVE_ABORT: an unexpected guide is published; review before archiving';
  end if;

  select count(*) into n
  from public.creators
  where public_profile is not null
    and id <> '7b8056b2-c785-4a77-8623-b6e4ce6d3b3f';
  if n <> 6 then
    raise exception 'ARCHIVE_ABORT: expected 6 seeded public creator profiles, found %', n;
  end if;

  if exists (
    select 1 from public.creators
    where public_profile is not null
      and id not in (
        'e355a2b0-ec94-4123-b732-9f9f451d946c','10180dc0-485d-4246-a7e5-bfdee9132d63',
        '19094b01-0391-35ad-ff48-967a414d32c0','2e2dff32-09c2-444d-90f4-20dc4c38e781',
        '66d3dbae-67cd-7df9-383f-1aa29edad689','8671b8cf-cc59-6b79-48f8-51c463a7eafe',
        '7b8056b2-c785-4a77-8623-b6e4ce6d3b3f')
  ) then
    raise exception 'ARCHIVE_ABORT: an unexpected public creator profile exists; review before archiving';
  end if;
end
$precheck$;

update public.guides
set status = 'draft', updated_at = now()
where id in (
  '06ec038d-3d2d-d72f-051e-615f591fe21c','1ce845e3-0880-2f56-a3b2-70f2e544ab21',
  '30d760a5-1ee5-3416-b122-dd9edc7012d7','3338bfb4-a19f-8029-392a-b1a34fe58175',
  '70abfc90-1e00-264f-352e-735c23fd885e','7559c30e-083f-5db5-d9c8-3d68cb242ce9',
  'e1c2820d-25e5-9795-54b5-637be546e04a','e958953e-94b4-b754-67be-2b13526783fc')
and status = 'published';

update public.creators
set public_profile = null, updated_at = now()
where id in (
  'e355a2b0-ec94-4123-b732-9f9f451d946c','10180dc0-485d-4246-a7e5-bfdee9132d63',
  '19094b01-0391-35ad-ff48-967a414d32c0','2e2dff32-09c2-444d-90f4-20dc4c38e781',
  '66d3dbae-67cd-7df9-383f-1aa29edad689','8671b8cf-cc59-6b79-48f8-51c463a7eafe')
and public_profile is not null;

do $postcheck$
declare
  n integer;
begin
  select count(*) into n from public.guides where status = 'published';
  if n <> 0 then
    raise exception 'ARCHIVE_ABORT: % guides still published after archive', n;
  end if;

  select count(*) into n
  from public.creators
  where public_profile is not null
    and id <> '7b8056b2-c785-4a77-8623-b6e4ce6d3b3f';
  if n <> 0 then
    raise exception 'ARCHIVE_ABORT: % seeded creator profiles still public after archive', n;
  end if;

  raise notice 'ARCHIVE_OK: 8 guides drafted, 6 seeded creator profiles hidden, nothing deleted';
end
$postcheck$;

commit;
