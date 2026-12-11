/** Only a saved walk warms the offline copy, and only a saved walk offers installation. */
export function shouldWarmOffline(get: (key: string) => string | null, walkId: string) {
  try {
    return Boolean(get(`kinnso:walk:v1:${walkId}`));
  } catch {
    return false;
  }
}
