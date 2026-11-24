#!/usr/bin/env node
// Acceptance for the approved-walk loop on one origin. It reads only public pages: an approved
// market shows the creator version and the credited adoption link, and the destination page
// composes the same walk. Run it after seeding a pilot backend.
import {readFileSync} from 'node:fs';
import {enabledPilotPlans} from '../lib/walks/plans.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS ??= 'HK,TW';
const localHosts = new Set(['127.0.0.1', 'localhost']);
const localeUrls = {'zh-hk': 'zh-HK', 'zh-tw': 'zh-tw'};

export function parseArgs(argv) {
  const options = {origin: null, pilot: false, destinations: [], cookieJar: null};
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--origin') options.origin = argv[++index];
    else if (argv[index] === '--pilot') options.pilot = true;
    else if (argv[index] === '--cookie-jar') options.cookieJar = argv[++index];
    else if (argv[index] === '--destinations') {
      for (const pair of String(argv[++index]).split(',')) {
        const [locale, slug] = pair.split(':');
        if (locale && slug) options.destinations.push({locale, slug});
      }
    }
  }
  if (!options.origin) throw new Error('usage: check-walk-pilot-loop.mjs --origin <url> [--destinations zh-hk:west-kowloon,zh-hk:central-mid-levels,zh-tw:xinyi,zh-tw:dadaocheng,zh-hk:marina-bay] [--cookie-jar <file>] [--pilot]');
  const url = new URL(options.origin);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('origin must be http or https');
  if (!localHosts.has(url.hostname) && !options.pilot) throw new Error('BLOCKED: a remote origin needs --pilot');
  return {origin: url.origin, pilot: options.pilot, destinations: options.destinations, cookieJar: options.cookieJar};
}

/** Preview protection cookies, parsed from the Netscape file written by `vercel curl --cookie-jar`. */
export function cookieHeader(file, host) {
  if (!file) return '';
  const rows = readFileSync(file, 'utf8').split(/\r?\n/)
    .map(line => line.replace(/^#HttpOnly_/, ''))
    .filter(line => line && !line.startsWith('#'))
    .map(line => line.split('\t'))
    .filter(row => row.length === 7 && row[0].replace(/^\./, '') === host);
  return rows.map(row => `${row[5]}=${row[6]}`).join('; ');
}

function expect(html, test) {
  if (test.needle !== undefined && !html.includes(test.needle)) throw new Error(`missing ${test.label}`);
  if (test.forbidden !== undefined && html.includes(test.forbidden)) throw new Error(`unexpected ${test.label}`);
  if (test.pattern && !test.pattern.test(html)) throw new Error(`missing ${test.label}`);
}

export function walkChecks(plan) {
  return [
    {label: 'approved source', needle: '營運已核對創作者版本'},
    {label: 'reviewed fallback', forbidden: '已審核示範路線'},
    {label: 'walk title', needle: plan.title},
    {label: 'first stop', needle: plan.stops[0].name},
    {label: 'adoption link', pattern: /adopt=1&(?:amp;)?flow=[0-9a-f-]{36}&(?:amp;)?version=\d+/},
  ];
}

export async function verifyLoop(origin, destinations = [], fetchImpl = fetch) {
  const plans = enabledPilotPlans();
  if (!plans.length) throw new Error('NO_PILOT_PLANS: enable KINNSO_ARTICLE_PILOT_MARKETS');
  const results = [];
  for (const plan of plans) {
    const locale = localeUrls[plan.locale];
    if (!locale) throw new Error(`NO_PUBLIC_LOCALE: ${plan.locale}`);
    const walkUrl = `${origin}/${locale}/walks/${plan.id}`;
    const walkResponse = await fetchImpl(walkUrl);
    if (walkResponse.status !== 200) throw new Error(`walk page ${walkUrl} returned ${walkResponse.status}`);
    const walkHtml = await walkResponse.text();
    for (const test of walkChecks(plan)) expect(walkHtml, test);
    let destination = 'skipped';
    const match = destinations.find(candidate => candidate.locale === plan.locale && candidate.slug === plan.destinationSlug);
    const slug = match?.slug;
    if (slug) {
      const destinationUrl = `${origin}/${locale}/destinations/${slug}`;
      const response = await fetchImpl(destinationUrl);
      if (response.status !== 200) throw new Error(`destination page ${destinationUrl} returned ${response.status}`);
      const html = await response.text();
      expect(html, {label: 'destination walk title', needle: plan.title});
      expect(html, {label: 'destination adoption link', pattern: /adopt=1&(?:amp;)?flow=/});
      destination = `composed(${slug})`;
    }
    results.push(`${locale}\twalk=approved\tdestination=${destination}`);
  }
  return results;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href) {
  const {origin, destinations, cookieJar} = parseArgs(process.argv.slice(2));
  const cookie = cookieHeader(cookieJar, new URL(origin).host);
  const fetching = (url, init = {}) => fetch(url, {...init, headers: {...(init.headers ?? {}), ...(cookie ? {cookie} : {})}});
  verifyLoop(origin, destinations, fetching)
    .then(results => { for (const line of results) console.log(line); })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
