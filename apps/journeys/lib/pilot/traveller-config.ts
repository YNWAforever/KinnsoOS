import type { Environment } from '../contracts/capabilities.ts';

export function travellerPilotConfigured(env: Environment): boolean {
  return [env.KINNSO_TRAVELLER_PILOT_RUN_ID, env.KINNSO_TRAVELLER_PILOT_CITY_IDS].some(
    value => typeof value === 'string' && value.length > 0,
  );
}

export function travellerPilotEntryConfigured(env: Environment): boolean {
  return [env.KINNSO_TRAVELLER_PILOT_RUN_ID, env.KINNSO_TRAVELLER_PILOT_CITY_IDS].some(
    value => typeof value === 'string' && value.trim().length > 0,
  );
}
