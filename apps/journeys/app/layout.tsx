import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import "./globals.css";
import "./travel/workbench.css";
import "./travel/destination-walk.css";
import "./integration/integration.css";
import "./integration/localized-entry.css";
import "./travel/picks.css";
import {UnsavedDraftNavigationProvider} from './travel/UnsavedDraftGuard';
import {DocumentLanguage} from './DocumentLanguage';
import {publicLanguage} from '../lib/seo/public-language';
import {observePage} from '../lib/discovery-metrics/observe.server';
import {DiscoveryReferral} from './travel/DiscoveryReferral';
import {discoveryEnabled, excludedHeaders, preference} from '../lib/discovery-metrics/referral';
export const metadata: Metadata = {
  title: {
    default: "KINNSO — Explore, plan & record",
    template: "%s | KINNSO",
  },
  description: "Discover creator routes and shape your next trip.",
  icons: { icon: "/favicon.svg" },
  robots: { index: false, follow: false },
};
export default async function Layout({ children }: { children: React.ReactNode }) {
  const request = await headers();
  const locale = publicLanguage(request.get('x-kinnso-locale')??'')??'zh-HK';
  const discovery = discoveryEnabled(process.env, request);
  if (discovery) observePage(request);
  return (
    <html lang={locale}>
      <body>
        <DocumentLanguage/>
        <UnsavedDraftNavigationProvider>{children}</UnsavedDraftNavigationProvider>
        {discovery && <Suspense fallback={null}>
          <DiscoveryReferral initial={preference(request)} blocked={excludedHeaders(request)}
            generalEnabled={(process.env.KINNSO_ENABLED_CAPABILITIES ?? '').split(',').includes('telemetry')}/>
        </Suspense>}
      </body>
    </html>
  );
}
