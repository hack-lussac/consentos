import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlatformConsent, shopifySignals, wordpressSignals } from '../dist/platform-bridge.js';

const yes = { FUNCTIONAL: true, ANALYTICS: true, ADVERTISING: false };

test('Shopify signals follow the three categories', () => {
  assert.deepEqual(shopifySignals(yes), { analytics: true, marketing: false, preferences: true });
});
test('WordPress signals use the WP Consent API names', () => {
  assert.deepEqual(wordpressSignals(yes), { preferences: 'allow', statistics: 'allow', 'statistics-anonymous': 'allow', marketing: 'deny' });
});
test('Shopify: sends the choice when the Customer Privacy API is ready', () => {
  const seen = [];
  applyPlatformConsent({ Shopify: { customerPrivacy: { setTrackingConsent: (s) => seen.push(s) } } }, yes);
  assert.deepEqual(seen, [{ analytics: true, marketing: false, preferences: true }]);
});
test('Shopify: loads the API first when it is not ready, and sends nothing if loading fails', () => {
  const win = { Shopify: { loadFeatures: (f, cb) => { win.loaded = f; win.cb = cb; } } };
  applyPlatformConsent(win, yes);
  assert.deepEqual(win.loaded, [{ name: 'consent-tracking-api', version: '0.1' }]);
  const seen = []; win.Shopify.customerPrivacy = { setTrackingConsent: (s) => seen.push(s) };
  win.cb(new Error('no')); assert.equal(seen.length, 0);
  win.cb(null); assert.equal(seen.length, 1);
});
test('WordPress: sets opt-in type once and each category', () => {
  const calls = [], events = [];
  const win = { wp_set_consent: (c, v) => calls.push([c, v]), CustomEvent: class { constructor(n) { this.n = n; } }, dispatchEvent: (e) => events.push(e.n) };
  applyPlatformConsent(win, yes);
  assert.equal(win.wp_consent_type, 'optin'); assert.deepEqual(events, ['wp_consent_type_defined']);
  assert.deepEqual(calls, [['preferences', 'allow'], ['statistics', 'allow'], ['statistics-anonymous', 'allow'], ['marketing', 'deny']]);
  applyPlatformConsent(win, yes); assert.equal(events.length, 1, 'type is announced once');
});
test('a site with neither platform is untouched, and errors never escape', () => {
  assert.doesNotThrow(() => applyPlatformConsent({}, yes));
  assert.doesNotThrow(() => applyPlatformConsent({ Shopify: { customerPrivacy: { setTrackingConsent: () => { throw new Error('x'); } } }, wp_set_consent: () => { throw new Error('y'); } }, yes));
});
