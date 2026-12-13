-- Independent of Remix content. The owner imports verified, gzipped JSON by SQL.
create table public.editorial_copies (
  edition text collate "C" not null
    check (edition in ('zh-hk', 'zh-tw', 'en', 'zh-cn', 'ja', 'ko', 'th')),
  slug text collate "C" not null
    check (slug ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,115}$'),
  category text collate "C" not null
    check (category in ('destinations', 'dining', 'shopping')),
  source_id bigint not null check (source_id > 0),
  digest text collate "C" not null,
  payload bytea not null,
  active boolean not null default false,
  primary key (edition, slug),

  -- The source and URL holds apply independently, including to inactive copies.
  constraint editorial_copies_hold check (
    source_id <> 387
    and lower(slug) <> 'taipei-101'
    and lower(slug) not like '%tips-travel-taiwan-taipei-101-info%'
  ),
  -- Check the gzip signature and compressed size. The importer verifies the JSON.
  constraint editorial_copies_gzip check (
    octet_length(payload) between 20 and 524288
    and substring(payload from 1 for 3) = decode('1f8b08', 'hex')
  ),
  -- Exact equality also requires all 64 hex characters in lowercase.
  constraint editorial_copies_sha256 check (
    digest = encode(extensions.digest(payload, 'sha256'), 'hex')
  )
);

-- Supabase defaults can grant ALL, including to service_role. Its BYPASSRLS
-- permits server-side GETs by edition, slug and active without a client policy.
alter table public.editorial_copies enable row level security;
revoke all on table public.editorial_copies from public, anon, authenticated, service_role;
grant select on table public.editorial_copies to service_role;
