SELECT md5(jsonb_build_object(
  'ledger', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(version, name, statements) ORDER BY version), '[]'::jsonb)
    FROM supabase_migrations.schema_migrations
  ),
  'runtime_flags', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(flag, enabled) ORDER BY flag), '[]'::jsonb)
    FROM kinnso_internal.runtime_flags
  ),
  'schemas', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(nspname, pg_get_userbyid(nspowner), nspacl::text)
      ORDER BY nspname), '[]'::jsonb)
    FROM pg_namespace WHERE nspname IN ('public', 'kinnso_internal', 'app_private', 'auth', 'storage')
  ),
  'roles', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb,
      rolcanlogin, rolreplication, rolbypassrls, rolconnlimit
    ) ORDER BY rolname), '[]'::jsonb)
    FROM pg_roles WHERE rolname !~ '^pg_'
  ),
  'memberships', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      role.rolname, member.rolname, grantor.rolname, membership.admin_option,
      to_jsonb(membership)->'inherit_option', to_jsonb(membership)->'set_option'
    ) ORDER BY role.rolname, member.rolname, grantor.rolname), '[]'::jsonb)
    FROM pg_auth_members AS membership
    JOIN pg_roles AS role ON role.oid = membership.roleid
    JOIN pg_roles AS member ON member.oid = membership.member
    JOIN pg_roles AS grantor ON grantor.oid = membership.grantor
  ),
  'relations', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      namespace.nspname, relation.relname, relation.relkind, relation.relrowsecurity,
      relation.relforcerowsecurity, pg_get_userbyid(relation.relowner), relation.relacl::text
    ) ORDER BY namespace.nspname, relation.relname), '[]'::jsonb)
    FROM pg_class AS relation
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname IN ('public', 'kinnso_internal', 'app_private')
      AND relation.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
  ),
  'columns', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      table_schema, table_name, column_name, data_type, udt_schema, udt_name,
      is_nullable, column_default, generation_expression
    ) ORDER BY table_schema, table_name, ordinal_position), '[]'::jsonb)
    FROM information_schema.columns
    WHERE table_schema IN ('public', 'kinnso_internal', 'app_private')
  ),
  'column_acls', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      namespace.nspname, relation.relname, attribute.attname, attribute.attacl::text
    ) ORDER BY namespace.nspname, relation.relname, attribute.attnum), '[]'::jsonb)
    FROM pg_attribute AS attribute
    JOIN pg_class AS relation ON relation.oid = attribute.attrelid
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE attribute.attnum > 0 AND NOT attribute.attisdropped AND attribute.attacl IS NOT NULL
      AND namespace.nspname IN ('public', 'kinnso_internal', 'app_private')
  ),
  'constraints', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      namespace.nspname, relation.relname, constraint_row.conname,
      constraint_row.contype, pg_get_constraintdef(constraint_row.oid)
    ) ORDER BY namespace.nspname, relation.relname, constraint_row.conname), '[]'::jsonb)
    FROM pg_constraint AS constraint_row
    JOIN pg_class AS relation ON relation.oid = constraint_row.conrelid
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname IN ('public', 'kinnso_internal', 'app_private')
  ),
  'triggers', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      namespace.nspname, relation.relname, trigger_row.tgname,
      trigger_row.tgenabled, pg_get_triggerdef(trigger_row.oid)
    ) ORDER BY namespace.nspname, relation.relname, trigger_row.tgname), '[]'::jsonb)
    FROM pg_trigger AS trigger_row
    JOIN pg_class AS relation ON relation.oid = trigger_row.tgrelid
    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE NOT trigger_row.tgisinternal AND namespace.nspname IN ('public', 'kinnso_internal', 'app_private', 'auth', 'storage')
  ),
  'indexes', (
    SELECT coalesce(jsonb_agg(indexdef ORDER BY schemaname, tablename, indexname), '[]'::jsonb)
    FROM pg_indexes WHERE schemaname IN ('public', 'kinnso_internal', 'app_private')
  ),
  'functions', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      namespace.nspname, routine.proname, pg_get_function_identity_arguments(routine.oid),
      pg_get_userbyid(routine.proowner), routine.prosecdef, routine.proconfig::text,
      routine.proacl::text, pg_get_functiondef(routine.oid)
    ) ORDER BY namespace.nspname, routine.proname,
      pg_get_function_identity_arguments(routine.oid), routine.oid), '[]'::jsonb)
    FROM pg_proc AS routine
    JOIN pg_namespace AS namespace ON namespace.oid = routine.pronamespace
    WHERE namespace.nspname IN ('public', 'kinnso_internal', 'app_private') AND routine.prokind <> 'a'
  ),
  'policies', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(
      schemaname, tablename, policyname, permissive, roles::text, cmd, qual, with_check
    ) ORDER BY schemaname, tablename, policyname), '[]'::jsonb)
    FROM pg_policies WHERE schemaname IN ('public', 'kinnso_internal', 'app_private')
  ),
  'extensions', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(extname, extversion, extnamespace::regnamespace::text)
      ORDER BY extname), '[]'::jsonb)
    FROM pg_extension
  ),
  'database_settings', (
    SELECT coalesce(jsonb_agg(jsonb_build_array(setting_row.setconfig)
      ORDER BY setting_row.setconfig::text), '[]'::jsonb)
    FROM pg_db_role_setting AS setting_row
    JOIN pg_database AS database_row ON database_row.oid = setting_row.setdatabase
    WHERE database_row.datname = current_database() AND setting_row.setrole = 0
  )
)::text)
