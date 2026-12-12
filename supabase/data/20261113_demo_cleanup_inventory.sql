-- PRIVATE OUTPUT: contains application data. Redirect to .local-private, never git.
-- Read-only, consistent snapshot; no auth secrets or persistent database writes.
-- Run with psql -X -q -v ON_ERROR_STOP=1 -f <this file>.
\set ON_ERROR_STOP on
\pset tuples_only on
\pset format unaligned
\pset pager off
begin isolation level repeatable read read only;
set local statement_timeout = '60s';
select jsonb_build_object('kind','metadata','capturedAt',now(),
  'databaseVersion',current_setting('server_version'),
  'migrationCount',(select count(*) from supabase_migrations.schema_migrations),
  'latestMigration',(select max(version) from supabase_migrations.schema_migrations));
select jsonb_build_object('kind','foreignKeys','rows',coalesce(jsonb_agg(x order by x.source_schema,x.source_table,x.constraint_name),'[]'::jsonb))
from (
  select ns.nspname as source_schema,src.relname as source_table,c.conname as constraint_name,
    tn.nspname as target_schema,tgt.relname as target_table,c.confdeltype as delete_action,
    array(select a.attname from unnest(c.conkey) with ordinality k(attnum,n)
          join pg_attribute a on a.attrelid=src.oid and a.attnum=k.attnum order by k.n) as source_columns,
    array(select a.attname from unnest(c.confkey) with ordinality k(attnum,n)
          join pg_attribute a on a.attrelid=tgt.oid and a.attnum=k.attnum order by k.n) as target_columns
  from pg_constraint c join pg_class src on src.oid=c.conrelid
  join pg_namespace ns on ns.oid=src.relnamespace
  join pg_class tgt on tgt.oid=c.confrelid join pg_namespace tn on tn.oid=tgt.relnamespace
  where c.contype='f' and ns.nspname in ('public','kinnso_internal')
) x;
select jsonb_build_object('kind','triggers','rows',coalesce(jsonb_agg(x order by x.schema,x.table_name,x.trigger_name),'[]'::jsonb))
from (
  select ns.nspname as schema,c.relname as table_name,t.tgname as trigger_name,
    pg_get_triggerdef(t.oid) as definition,pg_get_functiondef(t.tgfoid) as function_definition
  from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace ns on ns.oid=c.relnamespace
  where not t.tgisinternal and ns.nspname in ('public','kinnso_internal')
) x;
-- Fully qualify catalog names; include internal application tables so cascade
-- and trigger side effects are visible. No platform auth/session/vault rows.
select format('select jsonb_build_object(''kind'',''table'',''schema'',%L,''name'',%L,''rows'',coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),''[]''::jsonb)) from %I.%I t;',
  n.nspname,c.relname,n.nspname,c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','kinnso_internal') and c.relkind in ('r','p') order by n.nspname,c.relname
\gexec
select jsonb_build_object('kind','authIdentityReview','rows',coalesce(jsonb_agg(x order by x.id),'[]'::jsonb))
from (select id,email,created_at,last_sign_in_at from auth.users) x;
rollback;
