import 'server-only';
import type {DiscoveryReport, Locale} from './contracts.ts';

type Names = Partial<Record<Exclude<Locale, 'none'>, string>>;
type PublicRecord = {qid: string; names: Names};

// Only read the public directory after authorization and validation of the aggregate report.
export async function enrichReport(report: DiscoveryReport): Promise<DiscoveryReport> {
  const keys = new Set(report.top.filter(item => item.surface !== 'articles').map(item => item.content.toUpperCase()));
  if (!keys.size) return report;

  const inventory = await import('../places/world-data.json', {with: {type: 'json'}}).catch(() => null);
  if (!inventory) return report;
  const {cities, places} = inventory.default as {cities: Record<string, PublicRecord>; places: PublicRecord[]};
  const placeNames = new Map<string, Names>();
  for (const place of places) {
    if (keys.has(place.qid)) placeNames.set(place.qid, place.names);
  }
  const top = report.top.map(item => {
    if (item.surface === 'articles' || item.locale === 'none') return item;
    const qid = item.content.toUpperCase();
    const names = item.surface === 'city' ? cities[qid]?.names : placeNames.get(qid);
    const label = names?.[item.locale] ?? names?.en;
    return label ? {...item, label} : item;
  });
  return {...report, top};
}
