import type {Environment} from '../contracts/capabilities.ts';

// Only explicitly deployed release projections can affect public pages.
// The authoring switch is independent so a write freeze preserves tombstones.
export function readReleases(env:Environment) {
  return env.KINNSO_EDITORIAL_RELEASES_ENABLED==='true';
}
