import type { MetadataRoute } from 'next';

/** Installable route app: saved walks stay readable offline from the home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Kinnso OS 路線',
    short_name: 'Kinnso 路線',
    description: '在西九文化區與台北信義散步，保留創作者署名，並在沒有網絡時閱讀已儲存的路線。',
    lang: 'zh-HK',
    start_url: '/zh-HK/walks',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#151a17',
    theme_color: '#151a17',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
