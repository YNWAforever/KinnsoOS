import type { Check, CheckResult } from '../types'

/** The live sitemap must cover the expected published URL set. */
export const sitemapSuperset: Check = async ({ legacy, newstack }) => {
  const expected = await legacy.expectedUrlPaths()
  let actual: Set<string>
  try {
    actual = await newstack.sitemapUrls()
  } catch (error) {
    return [{
      check: 'sitemap-superset',
      target: 'web sitemap',
      status: 'fail',
      detail: error instanceof Error ? error.message : 'Unable to read the web sitemap',
    }]
  }
  const missing = [...expected].filter((p) => !actual.has(p))
  if (missing.length === 0) {
    return [{
      check: 'sitemap-superset',
      target: 'web sitemap',
      status: 'pass',
      detail: `${expected.size} expected URLs present`,
    }]
  }
  return missing.map((p): CheckResult => ({
    check: 'sitemap-superset',
    target: p,
    status: 'fail',
    detail: 'missing from sitemap',
  }))
}
