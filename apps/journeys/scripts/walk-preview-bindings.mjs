import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolatedRef } from './walk-hosted-target.mjs';
import { readEnvFile, envFile } from './pilot-release.mjs';

// Pass these arguments to the existing Vercel deploy invocation as one array.
// All values are public origins. Deployment protection and credentials stay in the projects.
export function previewArgs(role, profile) {
  const ref = isolatedRef(profile);
  if (!['Journeys', 'editorial'].includes(role)) throw Error('Choose Journeys or editorial.');
  const url = `https://${ref}.supabase.co`;
  const keys =
    role === 'editorial'
      ? ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL', 'KINNSO_SUPABASE_URL']
      : ['KINNSO_SUPABASE_URL', 'KINNSO_APPROVED_SUPABASE_ORIGIN', 'KINNSO_LEGACY_AUTH_ORIGIN'];
  return [
    '--meta',
    `walkBackendBinding=${role}/${ref}/v1`,
    ...keys.flatMap((key) => ['--build-env', `${key}=${url}`, '--env', `${key}=${url}`]),
  ];
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(
    JSON.stringify(previewArgs(process.argv[2], readEnvFile(process.env.WALK_PILOT_PROFILE ?? envFile))),
  );
