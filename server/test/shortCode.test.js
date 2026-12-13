// Sprint 3: short ticket codes (tickets/shortCode.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateShortCode, normalizeShortCode, uniqueShortCode, SHORT_CODE_LENGTH } = require('../src/tickets/shortCode');

test('a new code is 6 letters/digits with no look-alikes (0 O 1 I)', () => {
  for (let i = 0; i < 2000; i++) {
    const code = generateShortCode();
    assert.equal(code.length, SHORT_CODE_LENGTH);
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  }
});

test('codes are spread out (no repeats in 2000 tries)', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) seen.add(generateShortCode());
  assert.equal(seen.size, 2000);
});

test('typed codes are cleaned up: lower case, spaces and hyphens are fine', () => {
  assert.equal(normalizeShortCode('k7m3qx'), 'K7M3QX');
  assert.equal(normalizeShortCode(' K7M-3QX '), 'K7M3QX');
  assert.equal(normalizeShortCode('K7M 3QX'), 'K7M3QX');
});

test('text that cannot be a short code is refused', () => {
  for (const bad of ['', 'K7M3Q', 'K7M3QXA', 'K0M3QX', 'K1M3QX', 'KOM3QX', 'EH1.12.3.abc', null, 42, 'x'.repeat(100)]) {
    assert.equal(normalizeShortCode(bad), null, String(bad));
  }
});

test('uniqueShortCode skips a code that is already taken', async () => {
  let calls = 0;
  const table = { findFirst: async () => (++calls === 1 ? { id: 1 } : null) };
  const code = await uniqueShortCode(table);
  assert.equal(calls, 2);
  assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
});

test('uniqueShortCode gives up after a few clashes instead of looping forever', async () => {
  const table = { findFirst: async () => ({ id: 1 }) };
  await assert.rejects(uniqueShortCode(table), /Could not pick a free ticket code/);
});
