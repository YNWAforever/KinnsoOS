/** Best-effort Vercel on-demand revalidation. Never throws: ISR TTL is the backstop. */
export type RevalidationResult = { attempted: number; failed: string[]; skipped: boolean };

const maxAttempts = 2;
const maxPaths = 25;
const pathPattern = /^\/(?!\/)[A-Za-z0-9._~!$&'()*+,;=:@%/-]{0,300}$/;

/**
 * Revalidates the requested paths, retrying only the ones that failed. Failures are
 * returned instead of swallowed so the caller can record them beside the content write;
 * a refresh outage must never turn a committed article sync into an error response.
 */
export async function revalidate(
  paths: string[],
  options: { fetch?: typeof fetch } = {},
): Promise<RevalidationResult> {
  const base = process.env.REVALIDATE_BASE_URL
  const secret = process.env.REVALIDATE_SECRET
  const unique = [...new Set(paths.filter(path => typeof path === 'string' && pathPattern.test(path)))].slice(0, maxPaths)
  if (!base || !secret) return { attempted: 0, failed: [], skipped: true }
  const send = options.fetch ?? fetch
  let pending = unique
  let attempted = 0
  for (let attempt = 0; attempt < maxAttempts && pending.length; attempt++) {
    const results = await Promise.allSettled(pending.map(async path => {
      const response = await send(`${base}/api/revalidate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-revalidate-secret': secret },
        body: JSON.stringify({ path }),
      })
      if (!response.ok) throw new Error(`revalidate ${path}: ${response.status}`)
      return path
    }))
    attempted += results.length
    pending = results.flatMap((result, index) => result.status === 'rejected' ? [pending[index]] : [])
  }
  return { attempted, failed: pending, skipped: false }
}
