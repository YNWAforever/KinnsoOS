import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveGenerationTarget, addNullableDefaults } from '../scripts/gen-kinnso-local-types.mjs';

const local = {
  KINNSO_TEST_TARGET: 'local', KINNSO_TEST_PROJECT: 'kinnsoos-b1-20261002',
  SUPABASE_URL: 'http://127.0.0.1:58421',
  SUPABASE_DB_CONTAINER: 'supabase_db_kinnsoos-b1-20261002',
  KINNSO_LOCAL_STACK_DIR: 'C:/verified/local-stack',
};

test('type generation resolves the approved isolated stack without a sibling-checkout dependency', () => {
  assert.deepEqual(resolveGenerationTarget(local, 'C:/checkout'), {
    project: local.KINNSO_TEST_PROJECT, container: local.SUPABASE_DB_CONTAINER,
    url: local.SUPABASE_URL, workdir: local.KINNSO_LOCAL_STACK_DIR,
  });
});

test('CI type generation uses only the checkout-owned local stack', () => {
  const env = { CI: 'true', KINNSO_TEST_TARGET: 'local', KINNSO_TEST_PROJECT: 'kinnso-v3',
    SUPABASE_URL: 'http://127.0.0.1:54421', SUPABASE_DB_CONTAINER: 'supabase_db_kinnso-v3' };
  assert.equal(resolveGenerationTarget(env, 'C:/checkout').workdir, 'C:/checkout');
  assert.throws(() => resolveGenerationTarget({ ...env, CI: 'false' }, 'C:/checkout'), /BLOCKED/);
});

test('type generation refuses cloud URLs, target mismatches and an implicit local workdir', () => {
  for (const override of [ { SUPABASE_URL: 'https://cloud.supabase.co' },
    { KINNSO_TEST_TARGET: 'production' }, { KINNSO_TEST_PROJECT: 'other' },
    { SUPABASE_DB_CONTAINER: 'supabase_db_other' }, { KINNSO_LOCAL_STACK_DIR: undefined } ]) {
    assert.throws(() => resolveGenerationTarget({ ...local, ...override }, 'C:/checkout'), /BLOCKED/);
  }
});

test('only DEFAULT NULL inputs of the matching public RPC signature are widened in either CLI format', () => {
  const definitions = [
    {name: 'update_trip', inputs: ['p_id', 'p_note', 'p_tags', 'p_limit'], nullable: ['p_note','p_tags']},
    {name: 'update_trip', inputs: ['p_note'], nullable: []},
  ];
  for (const quote of ['', '"']) {
    const key = name => quote + name + quote;
    const body = `{
      ${key('update_trip')}: { Args: { ${key('p_id')}: string; ${key('p_note')}?: string; ${key('p_tags')}?: (string)[]; ${key('p_limit')}?: number }; Returns: { ${key('p_note')}?: string }[] }
        | { Args: { ${key('p_note')}?: string }; Returns: number }
    }`;
    const document = publicFunctions => `export type Database = {
      private: { Functions: ${body} };
      public: { Functions: ${publicFunctions}; Tables: ${body} }
    }`.replaceAll('\n', '\r\n');
    const expected = body.replace(`${key('p_note')}?: string`, `${key('p_note')}?: string | null`)
      .replace(`${key('p_tags')}?: (string)[]`, `${key('p_tags')}?: (string)[] | null`);
    const result = addNullableDefaults(document(body), definitions);
    assert.equal(result, document(expected));
    assert.equal(addNullableDefaults(result, definitions), result);
  }
});

test('invalid CLI output is rejected before replacing the generated artifact', () => {
  assert.throws(() => addNullableDefaults('CLI failed', []), /Invalid generated/);
});
