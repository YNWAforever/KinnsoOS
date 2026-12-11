-- Remove SQL maintenance/DDL capabilities that the application API roles do not
-- need. Keep CRUD, explicit column grants, routines, RLS, owners and service_role.
-- MAINTAIN requires PostgreSQL 17, which is this project's database major.
-- The CLI generated this version at the actual UTC time. It sorts before the
-- already-applied future-dated privacy migration; the two changes are independent.
-- Release-time source, authority, history and preservation guards live in the
-- reviewed rollout driver. These idempotent statements remain replayable by the
-- ordinary migration framework without a private caller setting or role change.
DO $requirements$
BEGIN
  IF current_setting('server_version_num')::integer / 10000 <> 17 THEN
    RAISE EXCEPTION 'owned_api_privileges_require_postgresql_17';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'owned_api_privileges_required_role_missing';
  END IF;
END
$requirements$;

REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN
  ON ALL TABLES IN SCHEMA public
  FROM PUBLIC, anon, authenticated RESTRICT;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES, MAINTAIN
  ON TABLES FROM PUBLIC, anon, authenticated RESTRICT;

-- The eight equivalent supabase_admin-owned default items are not changed:
-- that is an internal provider role, and this caller cannot assume its authority.
-- No changes to functions, sequence defaults, installed triggers/FKs or data.
