// Rate limiter keys on Railway (found in testing: TC-SRV-02, TC-PW-32, TC-CERT-29).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { clientIp, accountOf } = require('../src/middleware/clientKey');

test('TC-SRV-02 fix: the visitor address comes from X-Real-IP (set by Railway\'s edge), not the changing proxy address', () => {
  // Two requests from the same visitor that came in through different Railway proxies.
  const a = { headers: { 'x-real-ip': '39.45.10.7' }, ip: '100.64.0.2' };
  const b = { headers: { 'x-real-ip': '39.45.10.7' }, ip: '100.64.0.9' };
  assert.equal(clientIp(a), '39.45.10.7');
  assert.equal(clientIp(a), clientIp(b)); // same counter
});

test('without X-Real-IP (on a laptop) it falls back to req.ip', () => {
  assert.equal(clientIp({ headers: {}, ip: '127.0.0.1' }), '127.0.0.1');
  assert.equal(clientIp({ headers: { 'x-real-ip': '  ' }, ip: '::1' }), '::1');
});

test('the account is the email in the body, trimmed and lower-cased', () => {
  assert.equal(accountOf({ body: { email: '  Ali@X.com ' } }), 'ali@x.com');
});

test('TC-PW-32 fix: change password (no email in the body) counts per logged-in user', () => {
  assert.equal(accountOf({ body: { currentPassword: 'x', newPassword: 'y' }, user: { id: 42 } }), 'user:42');
  assert.notEqual(accountOf({ body: {}, user: { id: 42 } }), accountOf({ body: {}, user: { id: 43 } }));
  assert.equal(accountOf({ body: {} }), ''); // logged out and no email: per address only
});
