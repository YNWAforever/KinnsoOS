import test from 'node:test';
import assert from 'node:assert/strict';
import { emailConfiguration, maskEmailAddress } from '../lib/email/config.ts';

test('the runtime email view masks the sender and reports credential presence', () => {
  const config = emailConfiguration({
    KINNSO_EMAIL_PROVIDER: 'resend',
    KINNSO_EMAIL_API_KEY: 're_test',
    KINNSO_EMAIL_FROM: 'Kinnso <business@fimmick.com>',
    KINNSO_SUPABASE_URL: 'https://example.supabase.co',
    KINNSO_SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
    KINNSO_SITE_URL: 'https://kinnso-os.vercel.app',
  });
  assert.deepEqual(config, {
    provider: 'resend',
    configured: true,
    serviceKeyPresent: true,
    siteUrlPresent: true,
    from: 'b***@fimmick.com',
  });
});

test('the runtime email view fails closed when the provider is not configured', () => {
  assert.deepEqual(emailConfiguration({ KINNSO_EMAIL_PROVIDER: 'none' }), {
    provider: 'none',
    configured: false,
    serviceKeyPresent: false,
    siteUrlPresent: false,
    from: null,
  });
});

test('the sender mask accepts bare addresses and rejects malformed values', () => {
  assert.equal(maskEmailAddress('business@fimmick.com'), 'b***@fimmick.com');
  assert.equal(maskEmailAddress('Kinnso <BUSINESS@FIMMICK.COM>'), 'b***@fimmick.com');
  assert.equal(maskEmailAddress('not-an-address'), null);
  assert.equal(maskEmailAddress('Kinnso <>'), null);
});
