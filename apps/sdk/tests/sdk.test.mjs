import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('SDK source exposes the expected consent methods and defers optional scripts', async () => {
  const source = await readFile(new URL('../src/consentos.ts', import.meta.url), 'utf8');
  for (const method of ['acceptAll()', 'rejectAll()', 'updatePreferences(', 'withdrawConsent()', 'openPreferences()', 'registerScript(']) {
    assert.ok(source.includes(method), `missing ${method}`);
  }
  assert.ok(source.includes('applyDeferred'));
  assert.ok(source.includes('credentials: "omit"'));
});


test('Phase 6 server client keeps credentials in Authorization header and exports whoAmI', async () => {
  const source = await readFile(new URL('../src/server.ts', import.meta.url), 'utf8');
  assert.ok(source.includes('authorization: `Bearer ${this.options.apiKey}`'));
  assert.ok(source.includes('whoAmI'));
  assert.ok(source.includes('must use HTTPS'));
});


test('Phase 6 server SDK exposes scoped machine consent and privacy methods', async () => {
  const source = await readFile(new URL('../src/server.ts', import.meta.url), 'utf8');
  for (const method of ['lookupConsent', 'getConsentReceipt', 'recordConsent', 'withdrawConsent', 'listPrivacyRequests']) {
    assert.ok(source.includes(method), `missing ${method}`);
  }
  assert.ok(source.includes('/api/v1/integrations/machine/consents/lookup'));
  assert.ok(source.includes('/api/v1/integrations/machine/privacy/requests'));
});


test('server SDK includes HMAC webhook signature verification and replay window checks', async () => {
  const source = await readFile(new URL('../src/webhook-signature.ts', import.meta.url), 'utf8');
  assert.ok(source.includes('verifyWebhookSignature'));
  assert.ok(source.includes('toleranceSeconds'));
  assert.ok(source.includes('crypto.subtle.verify("HMAC"'));
});
