import { fileURLToPath } from 'node:url';
import { verifyDatabaseTypes } from './db-type-provenance.mjs';

try {
  verifyDatabaseTypes(fileURLToPath(new URL('../', import.meta.url)));
} catch (error) {
  throw new Error('BLOCKED: database types or their provenance are missing or stale. Generate them from the approved migrated local stack with pnpm db:types; see docs/DEVELOPMENT.md.', { cause: error });
}
