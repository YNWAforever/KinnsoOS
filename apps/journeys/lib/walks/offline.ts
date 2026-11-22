export const offlineCacheName = 'kinnso-walk-offline-v1';

const assetPattern = /^(?:\/_next\/static\/|.*\.(?:css|js|woff2?|png|jpg|jpeg|webp|svg))$/i;

/** Assets worth keeping so a cached walk page can hydrate and print without a network. */
export function isCacheableAsset(pathname: string) {
  return assetPattern.test(pathname);
}

/** Every same-origin asset referenced by a walk document, deduplicated, in page order. */
export function warmAssets(html: string) {
  const found = new Set<string>();
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const value = match[1];
    if (!value.startsWith('/')) continue;
    const pathname = new URL(value, 'http://localhost').pathname;
    if (isCacheableAsset(pathname)) found.add(value);
  }
  return [...found];
}

export function offlineWarmPlan(href: string, html: string) {
  return [href, ...warmAssets(html)];
}

/** Only a saved walk warms the offline copy; an unsaved or unreadable route stays online-only. */
export function shouldWarmOffline(get: (key: string) => string | null, walkId: string) {
  try {
    return Boolean(get(`kinnso:walk:v1:${walkId}`));
  } catch {
    return false;
  }
}
