import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

export const host = 'kinnso-os.vercel.app';
export const production = {NODE_ENV:'production', VERCEL_ENV:'production', KINNSO_PUBLIC_DISCOVERY_ENABLED:'true'};
export const places = (cityId, count) => Array.from({length:count}, (_, i) => ({id:cityId + '-' + i, cityId}));
export const readings = (locale, count, ...cityIds) => Array.from({length:count}, (_, i) => {
  const id = 'destinations/post-' + i;
  return {
    id, locale, cityIds, title:'Story ' + i, category:'destinations', date:'2026-01-01',
    url:'https://www.kinnso.ai/' + locale.toLowerCase() + '/articles/' + id,
  };
});

// Bundle the server entry points together, replacing every request/data boundary.
const {outputFiles} = await build({
  stdin:{
    contents:[
      "export * from './lib/seo/discovery-index';",
      "export {default as sitemap} from './app/sitemap';",
      "export {default as robots} from './app/robots';",
    ].join('\n'),
    resolveDir:fileURLToPath(new URL('../../', import.meta.url)),
  },
  bundle:true, write:false, platform:'node', format:'cjs',
  plugins:[{name:'discovery-fixtures', setup(builder) {
    builder.onResolve({filter:/^(next\/headers|\.\.\/(places\/world|editorial\/archive))$/},
      ({path}) => ({path, external:true}));
  }}],
});
export function fixture({
  env = production, request = {host}, directory = () => places('Q90', 12),
  archive = () => [],
} = {}) {
  const calls = {directory:[], archive:[]};
  const dependencies = {
    'next/headers':{headers:async () => {
      if (!request) throw Error('no request context');
      return new Headers(request);
    }},
    '../places/world':{activeWorldDirectory:async locale => {
      calls.directory.push(locale);
      return directory();
    }},
    '../editorial/archive':{
      async readArchive(locale) {
        return {search(query) {
          calls.archive.push([locale, query]);
          return archive(locale);
        }};
      },
    },
  };
  const module = {exports:{}};
  new Function('module', 'require', 'process', outputFiles[0].text)(
    module, name => dependencies[name], {env},
  );
  return {...module.exports, calls};
}

// Exercise the real sitemap entry with synthetic public directory and archive data.
/** @param {boolean} pilotInterestEnabled @returns {Promise<string[]>} */
export async function publicDiscoveryPaths(pilotInterestEnabled) {
  const cityIds = Array.from({length:57}, (_, index) => 'Q' + (index + 1));
  const extraCity = 'Q58';
  const api = fixture({
    env: {...production, KINNSO_ENABLED_CAPABILITIES: pilotInterestEnabled ? 'pilotInterest' : ''},
    directory: () => [...cityIds, extraCity].flatMap(id => places(id, 5)),
    archive: locale => readings(locale, 12, ...cityIds,
      ...(['en', 'zh-HK'].includes(locale) ? [extraCity] : [])),
  });
  return (await api.sitemap()).map(({url}) => new URL(url).pathname).sort();
}
