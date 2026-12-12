import type {MetadataRoute} from 'next';
import {discoverySitemap} from '../lib/seo/discovery-index';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return discoverySitemap();
}
