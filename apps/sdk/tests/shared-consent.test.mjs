import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeShared, encodeShared, newest, readShared, sharedDomain, writeShared, SHARED_COOKIE } from '../dist/shared-consent.js';

/** A tiny browser cookie jar that refuses public suffixes and parent domains that do not contain the host. */
function jarFor(host, publicSuffixes = ['co.uk', 'com', 'org', 'in', 'co.in']) {
  const store = new Map();
  return {
    store,
    get: () => [...store.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
    set(line) {
      const [pair, ...attrs] = line.split(';').map((s) => s.trim());
      const [name, ...rest] = pair.split('=');
      const domain = attrs.find((a) => a.toLowerCase().startsWith('domain='))?.slice(7);
      const maxAge = attrs.find((a) => a.toLowerCase().startsWith('max-age='))?.slice(8);
      if (domain && (publicSuffixes.includes(domain) || !(host === domain || host.endsWith(`.${domain}`)))) return; // refused
      if (maxAge === '0') store.delete(name); else store.set(name, rest.join('='));
    },
  };
}

const state = { subjectRef: 'v-123', categories: { FUNCTIONAL: true, ANALYTICS: false, ADVERTISING: false }, savedAt: '2026-12-22T10:00:00.000Z', versions: { analytics: 3 } };

test('finds the shortest parent domain the browser accepts', () => {
  assert.equal(sharedDomain('shop.example.com', jarFor('shop.example.com')), 'example.com');
  assert.equal(sharedDomain('a.b.example.co.uk', jarFor('a.b.example.co.uk')), 'example.co.uk'); // never the public suffix co.uk
  assert.equal(sharedDomain('www.example.co.in', jarFor('www.example.co.in')), 'example.co.in');
});

test('there is nothing to share on a bare domain, localhost or an IP address', () => {
  assert.equal(sharedDomain('localhost', jarFor('localhost')), null);
  assert.equal(sharedDomain('127.0.0.1', jarFor('127.0.0.1')), null);
  assert.equal(sharedDomain('example.com', jarFor('example.com')), null);
});

test('the probe cookie is removed again', () => {
  const jar = jarFor('shop.example.com');
  sharedDomain('shop.example.com', jar);
  assert.equal(jar.get().includes('consentos_probe'), false);
});

test('writes the choice on the parent domain and another subdomain reads it back', () => {
  const jar = jarFor('shop.example.com');
  assert.equal(writeShared(state, 'shop.example.com', jar, true), true);
  assert.deepEqual(readShared(jar.get()), state);
  assert.equal(writeShared(state, 'localhost', jarFor('localhost'), false), false);
});

test('a damaged or forged cookie is ignored', () => {
  assert.equal(decodeShared('not-json'), null);
  assert.equal(decodeShared(encodeURIComponent('{"subjectRef":1}')), null);
  assert.equal(decodeShared(encodeURIComponent(JSON.stringify({ ...state, categories: { ANALYTICS: 'yes' } }))), null);
  assert.equal(readShared(`other=1; ${SHARED_COOKIE}=%7Bbroken`), null);
  assert.equal(readShared('other=1'), null);
});

test('the newest copy wins, so a withdrawal on one subdomain holds on the others', () => {
  const older = { ...state, savedAt: '2026-12-22T09:00:00.000Z' };
  const withdrawn = { ...state, categories: { FUNCTIONAL: true, ANALYTICS: false, ADVERTISING: false }, savedAt: '2026-12-22T11:00:00.000Z' };
  assert.equal(newest(older, withdrawn), withdrawn);
  assert.equal(newest(withdrawn, older), withdrawn);
  assert.equal(newest(null, older), older);
  assert.equal(newest(older, null), older);
});
