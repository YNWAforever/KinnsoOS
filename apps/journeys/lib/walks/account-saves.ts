const walkIdPattern = /^[a-z0-9-]{1,80}$/;

/** Validates the account payload before it can add any route to the hub. */
export function accountWalkIds(value: unknown): string[] | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const walkIds = (value as {walkIds?: unknown}).walkIds;
  if (!Array.isArray(walkIds) || walkIds.length > 100) return null;
  if (!walkIds.every(id => typeof id === 'string' && walkIdPattern.test(id))) return null;
  return [...new Set(walkIds as string[])];
}

/** Best-effort account sync; missing sign-in or storage never changes the device save. */
export function syncSavedWalk(walkId: string, saved: boolean) {
  void fetch('/api/walks/saved', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({walkId, saved}), keepalive: true}).catch(() => {});
}

export async function readAccountWalkIds(fetchImpl: typeof fetch = fetch): Promise<string[]> {
  try {
    const response = await fetchImpl('/api/walks/saved', {cache: 'no-store'});
    if (!response.ok) return [];
    const body = await response.json();
    return accountWalkIds(body?.data) ?? [];
  } catch {
    return [];
  }
}

/** Routes saved on the account but not yet on this device, in the catalogue's order. */
export function accountWalkPlans<T extends {id: string}>(plans: readonly T[], deviceSaved: ReadonlySet<string>, accountIds: readonly string[]): T[] {
  const account = new Set(accountIds);
  return plans.filter(plan => account.has(plan.id) && !deviceSaved.has(plan.id));
}
