import type {MetadataRoute} from 'next';
import {discoverySitemap} from '../lib/seo/discovery-index';
import {CONSOLIDATED_ORIGIN} from '../lib/seo/migration-policy';

export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const entries = await discoverySitemap();
  const rules = {userAgent:'*', disallow:'/'};
  if (!entries.length) return {rules};
  // Anchor every exception so queries, descendants and place details stay blocked.
  const sitemap = new URL('/sitemap.xml', CONSOLIDATED_ORIGIN);
  // Crawlers also check robots.txt before retrieving the advertised XML.
  const allow = [sitemap.pathname + '$', ...entries.map(({url}) => new URL(url).pathname + '$')];
  return {rules:{...rules, allow}, sitemap:sitemap.href};
}
