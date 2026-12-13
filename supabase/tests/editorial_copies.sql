-- Run as the migration owner on a disposable database. No fixtures persist.
\set ON_ERROR_STOP on
begin;

do $test$
declare
  copies constant regclass := 'public.editorial_copies';
  -- gzip of {"title":"Fixture"} and its independently computed SHA-256.
  body constant bytea := decode('1f8b08000000000002ffab562ac92cc94955b25272cbac28292d4a55aa0500f35290f513000000', 'hex');
  hash constant text := 'f50b040fc9c72d4d231d717b3be0c3a03be4103a66dc44b4f5ba2fcc50b91cae';
  article constant text := 'Fixture_1-' || repeat('a', 106);
  bad record;
  bytes bytea;
  r text;
  got public.editorial_copies%rowtype;
begin
  if not (select relrowsecurity from pg_class where oid = copies) then
    raise exception 'editorial_copies requires RLS';
  end if;
  -- Check direct grants (including PUBLIC) and effective, inherited privileges.
  if exists (
    select from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.oid = copies and a.grantee <> c.relowner
      and (a.grantee <> 'service_role'::regrole or a.privilege_type <> 'SELECT' or a.is_grantable)
  ) then raise exception 'unexpected editorial_copies grant'; end if;

  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if has_any_column_privilege(r, copies, 'INSERT,UPDATE,REFERENCES')
      or has_table_privilege(r, copies, 'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
      or has_any_column_privilege(r, copies, 'SELECT') is distinct from (r = 'service_role')
    then raise exception 'unsafe editorial_copies privileges for %', r; end if;
  end loop;

  -- A slug can be reused across editions, but never across categories in one edition.
  insert into public.editorial_copies (edition, slug, category, source_id, digest, payload)
    values ('en', article, 'dining', 4000000000, hash, body),
           ('zh-hk', article, 'destinations', 4000000000, hash, body);
  if exists (select from public.editorial_copies where slug = article and active is not false)
    then raise exception 'new copies must be inactive'; end if;
  begin
    insert into public.editorial_copies (edition, slug, category, source_id, digest, payload)
      values ('en', article, 'shopping', 1, hash, body);
    raise exception 'duplicate edition and slug accepted';
  exception when unique_violation then null; end;

  -- Each invalid change targets an existing inactive row and changes one field.
  for bad in select * from (values
    ('edition', 'zh-HK'), ('edition', 'fr'), ('category', 'travel'),
    ('slug', ''), ('slug', '-start'), ('slug', 'a/b'), ('slug', 'caf' || chr(233)),
    ('slug', article || 'x'), ('slug', 'taipei-101'),
    ('slug', 'tips-travel-taiwan-taipei-101-info'),
    ('slug', 'Tips-Travel-Taiwan-Taipei-101-INFO'),
    ('source_id', '0'), ('source_id', '387'),
    ('digest', upper(hash)), ('digest', repeat('0', 64))
  ) as cases(field, val) loop
    begin
      execute format('update public.editorial_copies set %I = %L where edition = ''en'' and slug = $1',
                     bad.field, bad.val) using article;
      raise exception 'accepted invalid % = %', bad.field, bad.val;
    exception when check_violation then null; end;
  end loop;

  -- Pad the gzip comment to exactly 512 KiB, retaining a valid compressed stream.
  bytes := set_byte(substring(body from 1 for 10), 3, 8)
    || convert_to(repeat('x', 524288 - octet_length(body) - 1), 'UTF8')
    || decode('00', 'hex') || substring(body from 11);
  update public.editorial_copies set payload = bytes, digest = encode(sha256(bytes), 'hex')
    where edition = 'zh-hk' and slug = article;
  foreach bytes in array array[''::bytea, set_byte(body, 0, 0), bytes || decode('00', 'hex')] loop
    begin
      update public.editorial_copies set payload = bytes, digest = encode(sha256(bytes), 'hex')
        where edition = 'zh-hk' and slug = article;
      raise exception 'accepted invalid payload of % bytes', octet_length(bytes);
    exception when check_violation then null; end;
  end loop;

  update public.editorial_copies set active = true where edition = 'en' and slug = article;
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    begin
      perform payload from public.editorial_copies where edition = 'en' and slug = article and active;
      raise exception '% could query copies', r;
    exception when insufficient_privilege then null; end;
    reset role;
  end loop;

  set local role service_role;
  select * into strict got from public.editorial_copies
    where edition = 'en' and slug = article and active;
  if got.payload is distinct from body or got.digest is distinct from hash
    then raise exception 'unexpected service read'; end if;
  begin
    insert into public.editorial_copies (edition, slug, category, source_id, digest, payload)
      values ('ja', article, 'shopping', 1, hash, body);
    raise exception 'service_role inserted a copy';
  exception when insufficient_privilege then null; end;
  begin
    update public.editorial_copies set active = false where edition = 'en' and slug = article;
    raise exception 'service_role changed activation';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.editorial_copies where edition = 'en' and slug = article;
    raise exception 'service_role deleted a copy';
  exception when insufficient_privilege then null; end;
  reset role;
end $test$;

rollback;
