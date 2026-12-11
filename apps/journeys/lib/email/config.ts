import { emailProvider, emailServiceKey } from './provider.ts';

/** Mask a From header to a domain and one local-part character. Never return the full address. */
export function maskEmailAddress(value: string): string | null {
  const match = value.match(/<([^<>]+)>/);
  const address = (match?.[1] ?? value).trim();
  const at = address.lastIndexOf('@');
  if (at <= 0 || at === address.length - 1) return null;
  const local = address.slice(0, at);
  const domain = address.slice(at + 1).toLowerCase();
  return `${local.slice(0, 1).toLowerCase()}***@${domain}`;
}

export type EmailConfiguration = {
  provider: string;
  configured: boolean;
  serviceKeyPresent: boolean;
  siteUrlPresent: boolean;
  from: string | null;
};

/** Safe, send-free view of the email runtime configuration. */
export function emailConfiguration(env: Record<string, string | undefined> = process.env): EmailConfiguration {
  const provider = emailProvider(env);
  return {
    provider: provider.name,
    configured: provider.configured,
    serviceKeyPresent: Boolean(emailServiceKey(env)),
    siteUrlPresent: Boolean(env.KINNSO_SITE_URL),
    from: maskEmailAddress(env.KINNSO_EMAIL_FROM ?? ''),
  };
}
