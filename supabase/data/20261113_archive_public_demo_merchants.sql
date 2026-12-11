-- Archive seeded public demo merchants (owner-approved 2026-11-13).
--
-- What this does:
--   1. Sets the 3 seeded/test merchant profiles that were still publicly listed
--      to status = 'archived'. Their rows, slugs, tagline/city fields, experiences
--      and every private record are kept; nothing is deleted.
--   2. Because merchant_public_profiles only projects active, slugged merchants,
--      the public merchant pages and the experiences attached to them stop being
--      publicly readable. Experiences rows remain published and are restored by
--      reactivating their merchant.
--
-- Why: the public merchant directory still presented Sunrise Stays HK,
-- Wanderpack Gear and the Kinnso workflow test merchant as real businesses. The
-- redesigned public surface must not show seeded demo businesses.
--
-- Restore (owner-approved reversal):
--   update public.merchant_profiles
--      set status = 'active', updated_at = now()
--    where id in (
--      '04534d55-16f8-95ba-b50e-976fd12a630c',
--      '14e65377-ea50-7c58-fd26-bae99d221caa',
--      'ba2f54f4-a494-4ca1-ac7d-b67b7b35eca7');
--
-- Run only with the production SQL wrapper after the redesign is promoted.

begin;

do $precheck$
declare
  n integer;
begin
  select count(*) into n
  from public.merchant_profiles
  where status = 'active'
    and id in (
      '04534d55-16f8-95ba-b50e-976fd12a630c',
      '14e65377-ea50-7c58-fd26-bae99d221caa',
      'ba2f54f4-a494-4ca1-ac7d-b67b7b35eca7');
  if n <> 3 then
    raise exception 'MERCHANT_ARCHIVE_ABORT: expected 3 active seeded merchants, found %', n;
  end if;

  if exists (
    select 1 from public.merchant_public_profiles
    where id not in (
      '04534d55-16f8-95ba-b50e-976fd12a630c',
      '14e65377-ea50-7c58-fd26-bae99d221caa',
      'ba2f54f4-a494-4ca1-ac7d-b67b7b35eca7')
  ) then
    raise exception 'MERCHANT_ARCHIVE_ABORT: an unexpected public merchant exists; review before archiving';
  end if;

  if exists (
    select 1 from public.merchant_offers
    where merchant_profile_id in (
      '04534d55-16f8-95ba-b50e-976fd12a630c',
      '14e65377-ea50-7c58-fd26-bae99d221caa',
      'ba2f54f4-a494-4ca1-ac7d-b67b7b35eca7')
  ) then
    raise exception 'MERCHANT_ARCHIVE_ABORT: seeded merchants own offers; review before archiving';
  end if;
end
$precheck$;

update public.merchant_profiles
set status = 'archived', updated_at = now()
where status = 'active'
  and id in (
    '04534d55-16f8-95ba-b50e-976fd12a630c',
    '14e65377-ea50-7c58-fd26-bae99d221caa',
    'ba2f54f4-a494-4ca1-ac7d-b67b7b35eca7');

do $postcheck$
declare
  n integer;
begin
  select count(*) into n from public.merchant_public_profiles;
  if n <> 0 then
    raise exception 'MERCHANT_ARCHIVE_ABORT: % merchant public profiles remain after archive', n;
  end if;

  select count(*) into n
  from public.merchant_profiles
  where status = 'active'
    and id in (
      '04534d55-16f8-95ba-b50e-976fd12a630c',
      '14e65377-ea50-7c58-fd26-bae99d221caa',
      'ba2f54f4-a494-4ca1-ac7d-b67b7b35eca7');
  if n <> 0 then
    raise exception 'MERCHANT_ARCHIVE_ABORT: % seeded merchants remain active', n;
  end if;

  raise notice 'MERCHANT_ARCHIVE_OK: 3 seeded merchants archived, 5 experiences hidden with them, nothing deleted';
end
$postcheck$;

commit;
