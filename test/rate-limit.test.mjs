import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTSModule } from './load-ts.mjs';

const { FixedWindowRateLimiter, clientAddress } = loadTSModule('lib/rate-limit.ts');

test('fixed window rejects excess requests until the window resets', () => {
  const limiter = new FixedWindowRateLimiter({limit: 2, windowMs: 60_000});
  const start = 1_000_000;
  const first = limiter.consume('client-a', start);
  assert.deepEqual({...first}, {allowed: true, limit: 2, remaining: 1, retryAfterSeconds: 0});
  assert.equal(limiter.consume('client-a', start + 10_000).allowed, true);
  const limited = limiter.consume('client-a', start + 20_000);
  assert.equal(limited.allowed, false);
  assert.equal(limited.remaining, 0);
  assert.equal(limited.retryAfterSeconds, 40);
  assert.equal(limiter.consume('client-b', start + 20_000).allowed, true);
  assert.equal(limiter.consume('client-a', start + 59_999).allowed, false);
  assert.equal(limiter.consume('client-a', start + 60_000).allowed, true);
});

test('expired windows are pruned and retained keys stay bounded', () => {
  const limiter = new FixedWindowRateLimiter({limit: 1, windowMs: 1_000, maxKeys: 2});
  limiter.consume('old', 0);
  limiter.consume('expired', 1_500);
  limiter.consume('fresh', 1_600);
  assert.equal(limiter.consume('old', 1_700).allowed, true);
  limiter.consume('third', 1_800);
  limiter.consume('fourth', 1_900);
  // The oldest retained entry was evicted, so it gets a fresh window.
  assert.equal(limiter.consume('old', 2_000).allowed, true);
});

test('invalid limiter options are rejected', () => {
  assert.throws(() => new FixedWindowRateLimiter({limit: 0, windowMs: 1_000}), /limit must be a positive integer/);
  assert.throws(() => new FixedWindowRateLimiter({limit: 1, windowMs: 0}), /windowMs must be positive/);
  assert.throws(() => new FixedWindowRateLimiter({limit: 1, windowMs: 1_000, maxKeys: 0}), /maxKeys must be a positive integer/);
});

test('client address prefers Cloudflare and otherwise uses the proxy-appended hop', () => {
  const cf = new Request('https://www.dmark.is/api/scan/', {
    headers: {'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '198.51.100.4, 203.0.113.9'},
  });
  assert.equal(clientAddress(cf), '203.0.113.9');
  const direct = new Request('https://www.dmark.is/api/scan/', {
    headers: {'x-forwarded-for': '198.51.100.99, 198.51.100.4'},
  });
  assert.equal(clientAddress(direct), '198.51.100.4');
  assert.equal(clientAddress(new Request('https://www.dmark.is/api/scan/')), 'unknown');
  assert.equal(clientAddress(new Request('https://www.dmark.is/api/scan/', {
    headers: {'cf-connecting-ip': 'not an address'},
  })), 'unknown');
});
