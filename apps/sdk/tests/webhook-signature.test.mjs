import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyWebhookSignature } from '../dist/webhook-signature.js';

test('server SDK verifies HMAC over timestamp and exact raw body', async () => {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = '{"id":"evt_123","type":"consent.updated"}';
  const secret = 'whsec_test_secret';
  const signature = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  assert.equal(await verifyWebhookSignature({ timestamp, signature: `v1=${signature}`, secret, rawBody }), true);
  assert.equal(await verifyWebhookSignature({ timestamp, signature: `v1=${signature}`, secret: 'wrong', rawBody }), false);
  assert.equal(await verifyWebhookSignature({ timestamp: '1', signature: `v1=${signature}`, secret, rawBody }), false);
});
