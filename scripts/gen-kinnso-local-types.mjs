import process from 'node:process';
import console from 'node:console';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import path from 'node:path';
import ts from 'typescript';
import { assertMigrationLedger, migrationInventory, writeDatabaseTypes } from './db-type-provenance.mjs';

export function resolveGenerationTarget(env, root) {
  const isolated = env.KINNSO_TEST_PROJECT === 'kinnsoos-b1-20261002' &&
    env.SUPABASE_URL === 'http://127.0.0.1:58421' &&
    env.SUPABASE_DB_CONTAINER === 'supabase_db_kinnsoos-b1-20261002';
  const ci = env.CI === 'true' && env.KINNSO_TEST_PROJECT === 'kinnso-v3' &&
    env.SUPABASE_URL === 'http://127.0.0.1:54421' && env.SUPABASE_DB_CONTAINER;
  if (env.KINNSO_TEST_TARGET !== 'local' || !(isolated || ci) ||
      (isolated && !env.KINNSO_LOCAL_STACK_DIR)) {
    throw new Error('BLOCKED: explicit approved local schema generation target is required');
  }
  return { project: env.KINNSO_TEST_PROJECT, container: env.SUPABASE_DB_CONTAINER,
    url: env.SUPABASE_URL, workdir: isolated ? env.KINNSO_LOCAL_STACK_DIR : root };
}

export function addNullableDefaults(output, definitions) {
  const source = ts.createSourceFile('types.ts', output, ts.ScriptTarget.Latest);
  const database = source.statements.find(node => ts.isTypeAliasDeclaration(node) && node.name.text === 'Database');
  const property = (type, name) => type?.members?.find(member => member.name?.text === name)?.type;
  const functions = property(property(database?.type, 'public'), 'Functions');
  if (source.parseDiagnostics.length || !functions || !ts.isTypeLiteralNode(functions)) {
    throw new Error('Invalid generated Database.public.Functions');
  }
  const offsets = [];
  for (const fn of functions.members) {
    if (!ts.isPropertySignature(fn) || !fn.type) continue;
    const signatures = definitions.filter(def => def.name === fn.name.text);
    for (const variant of ts.isUnionTypeNode(fn.type) ? fn.type.types : [fn.type]) {
      const args = property(variant, 'Args');
      if (!args || !ts.isTypeLiteralNode(args)) continue;
      const names = args.members.map(arg => arg.name.text);
      const matching = signatures.filter(def => def.inputs.length === names.length && def.inputs.every(name => names.includes(name)));
      for (const arg of args.members) {
        if (!arg.questionToken || !matching.length || !matching.every(def => def.nullable.includes(arg.name.text))) continue;
        const types = ts.isUnionTypeNode(arg.type) ? arg.type.types : [arg.type];
        if (!types.some(type => ts.isLiteralTypeNode(type) && type.literal.kind === ts.SyntaxKind.NullKeyword)) offsets.push(arg.type.end);
      }
    }
  }
  // Insert in reverse source order to preserve CLI formatting and original node positions.
  for (const end of offsets.reverse()) output = output.slice(0, end) + ' | null' + output.slice(end);
  return output;
}

export function generate(env = process.env) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const target = resolveGenerationTarget(env, root);
  const config = readFileSync(path.join(target.workdir, 'supabase/config.toml'), 'utf8');
  if (!new RegExp('^project_id\\s*=\\s*"' + target.project + '"', 'm').test(config)) {
    throw new Error('BLOCKED: local stack directory identity mismatch');
  }
  const inspect = JSON.parse(execFileSync('docker', ['inspect', target.container], { encoding: 'utf8' }))[0];
  if (inspect.Config.Labels['com.supabase.cli.project'] !== target.project) {
    throw new Error('BLOCKED: container identity mismatch');
  }
  const inventory = migrationInventory(root);
  const readLedger = () => execFileSync('docker', ['exec', target.container, 'psql', '-X', '-U', 'postgres', '-d', 'postgres',
    '-v', 'ON_ERROR_STOP=1', '-Atc', 'select version from supabase_migrations.schema_migrations order by version'],
  { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
  assertMigrationLedger(inventory, readLedger());
  const cli = fileURLToPath(new URL('../node_modules/supabase/dist/supabase.js', import.meta.url));
  const output = execFileSync(process.execPath, [cli, 'gen', 'types', '--local', '--lang', 'typescript', '--workdir', target.workdir],
    { cwd: root, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, env: { ...env, DO_NOT_TRACK: '1', SUPABASE_INTERNAL_TELEMETRY_DISABLED: '1' } });
  const definitions = JSON.parse(execFileSync('docker', ['exec', target.container, 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-Atc', `
    select coalesce(json_agg(signature), '[]') from (
      select p.proname as name, array_agg(p.proargnames[i]) as inputs,
        coalesce(array_agg(p.proargnames[i]) filter (where pg_get_function_arg_default(p.oid, i) ~ '^NULL(::|$)'), '{}') as nullable
      from pg_proc p cross join lateral generate_subscripts(p.proargnames, 1) as i
      where p.pronamespace = 'public'::regnamespace and coalesce(p.proargmodes[i], 'i') in ('i','b','v')
      group by p.oid, p.proname
    ) signature`], { encoding: 'utf8' }));
  if (migrationInventory(root).migrationDigest !== inventory.migrationDigest) {
    throw new Error('BLOCKED: migration files changed during type generation');
  }
  writeDatabaseTypes(root, addNullableDefaults(output, definitions).trimEnd() + '\n', inventory, readLedger());
  console.log('Database types generated from the verified local migration head (ignored build input).');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) generate();
