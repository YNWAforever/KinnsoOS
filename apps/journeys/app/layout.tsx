import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";
import "./travel/workbench.css";
import "./travel/destination-walk.css";
import "./integration/integration.css";
import "./integration/localized-entry.css";
import "./travel/picks.css";
import {UnsavedDraftNavigationProvider} from './travel/UnsavedDraftGuard';
import {DocumentLanguage} from './DocumentLanguage';
import {publicLanguage} from '../lib/seo/public-language';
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
  const locale = publicLanguage((await headers()).get('x-kinnso-locale')??'')??'zh-HK';
  return (
    <html lang={locale}>
      <body><DocumentLanguage/><UnsavedDraftNavigationProvider>{children}</UnsavedDraftNavigationProvider></body>
    </html>
  );
}
