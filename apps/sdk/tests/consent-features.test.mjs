import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { consentModeDefaults, consentModeUpdate, sendConsentMode } from '../dist/consent-mode.js';
import { cookieDeletionStrings, domainCandidates, presentCookieNames } from '../dist/cookie-cleanup.js';

test('Consent Mode defaults deny everything optional and allow security storage', () => {
  const d = consentModeDefaults();
  for (const key of ['ad_storage', 'ad_user_data', 'ad_personalization', 'analytics_storage', 'functionality_storage', 'personalization_storage']) assert.equal(d[key], 'denied');
  assert.equal(d.security_storage, 'granted');
  assert.equal(d.wait_for_update, 500);
});

test('Consent Mode update maps ConsentOS categories to Google signals', () => {
  const u = consentModeUpdate({ FUNCTIONAL: false, ANALYTICS: true, ADVERTISING: false });
  assert.equal(u.analytics_storage, 'granted');
  assert.equal(u.ad_storage, 'denied');
  assert.equal(u.ad_user_data, 'denied');
  assert.equal(u.functionality_storage, 'denied');
  const ads = consentModeUpdate({ FUNCTIONAL: true, ANALYTICS: false, ADVERTISING: true });
  assert.equal(ads.ad_personalization, 'granted');
  assert.equal(ads.personalization_storage, 'granted');
});

test('sendConsentMode creates the dataLayer shim and pushes an arguments object', () => {
  const win = {};
  sendConsentMode(win, 'default', { ad_storage: 'denied' });
  assert.equal(win.dataLayer.length, 1);
  const entry = win.dataLayer[0];
  assert.equal(Array.isArray(entry), false, 'gtag must push arguments, not an array');
  assert.deepEqual([entry[0], entry[1], entry[2]], ['consent', 'default', { ad_storage: 'denied' }]);
});

test('cookie cleanup targets the host and every parent domain', () => {
  assert.deepEqual(domainCandidates('www.shop.acme.in'), ['www.shop.acme.in', 'shop.acme.in', 'acme.in']);
  assert.deepEqual(domainCandidates('localhost'), []);
  assert.deepEqual(domainCandidates('127.0.0.1'), []);
  const lines = cookieDeletionStrings('_ga', { hostname: 'www.acme.in', cookieDomain: '.acme.in', currentPath: '/shop/item' });
  assert.ok(lines.includes('_ga=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/'));
  assert.ok(lines.some((l) => l.endsWith('Path=/; Domain=acme.in')));
  assert.ok(lines.some((l) => l.includes('Path=/shop/item')));
  assert.deepEqual(cookieDeletionStrings('bad name;', { hostname: 'acme.in' }), []);
  assert.ok(cookieDeletionStrings('__Host-x', { hostname: 'acme.in' }).every((l) => l.includes('Secure') && !l.includes('Domain=')));
});

test('presentCookieNames parses document.cookie', () => {
  assert.deepEqual([...presentCookieNames('_ga=1; _fbp=fb.1; lang=en')], ['_ga', '_fbp', 'lang']);
  assert.equal(presentCookieNames('').size, 0);
});

test('browser SDK supports declarative blocking, cleanup, Consent Mode and withdrawal semantics', async () => {
  const source = await readFile(new URL('../src/consentos.ts', import.meta.url), 'utf8');
  for (const needle of ['data-consentos-category', 'data-consentos-src', 'cleanupCookies', 'googleConsentMode', 'renderCookieTable', 'allowCategory', 'needsReconsent', '"withdraw" : "deny"']) {
    assert.ok(source.includes(needle), `missing ${needle}`);
  }
});
