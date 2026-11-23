import { backendTarget, type Environment } from '../contracts/capabilities.ts';
import { readPublicRows } from '../seo/public-http.ts';
import type { Walk } from './plans.ts';

export function shopNotesEnabled(env: Environment) {
  return env.KINNSO_WALK_SHOP_NOTES === 'true' && (env.KINNSO_ENVIRONMENT === 'local' ||
    (env.VERCEL_ENV === 'preview' && env.KINNSO_SYNTHETIC_RUN === 'true'));
}

export async function withShopNotes(walk: Walk, env: Environment, transport: typeof fetch = fetch): Promise<Walk> {
  if (!shopNotesEnabled(env)) return walk;
  const target = backendTarget(env);
  if (!target) return walk;
  try {
    const rows = await readPublicRows(new URL('/rest/v1/rpc/get_kinnso_walk_shop_notes', target.origin), target.key, transport,
      { p_walk_id: walk.id }, { maxBytes: 32768 });
    const stops = walk.stops.map(stop => {
      // An approved route renames stops to snapshot identities; the reviewed stop remains the link key.
      const keys = [stop.id, stop.reviewedId].filter((key): key is string => typeof key === 'string' && key.length > 0);
      const matches = rows.filter(row => row && typeof row === 'object' && 'stop_id' in row && keys.includes(row.stop_id as string));
      if (matches.length !== 1) return stop;
      const { branch_name, note, expires_at } = matches[0] as Record<string, unknown>;
      if (typeof branch_name !== 'string' || !branch_name.trim() || branch_name.length > 120 ||
        typeof note !== 'string' || !note.trim() || note.length > 480 || typeof expires_at !== 'string' ||
        !(Date.parse(expires_at) > Date.now())) return stop;
      return { ...stop, shopNote: { branchName: branch_name, note, expiresAt: expires_at } };
    });
    return { ...walk, stops };
  } catch {
    return walk;
  }
}
