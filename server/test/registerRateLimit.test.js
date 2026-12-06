// NFR-12: sign-up is rate limited like login. The real auth router, so this checks the route itself.
// Each request has only an email, so register() stops at validation (400) and never reaches
// the database or sends an email; the 11th request for the same email is stopped by the limiter.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const authRoutes = require('../src/routes/auth');

test('NFR-12: the 11th sign-up for the same email within 15 minutes gets 429', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/api/auth/register`;
  const body = JSON.stringify({ email: `nfr12-${Date.now()}@example.com` });
  try {
    const statuses = [];
    let last;
    for (let i = 0; i < 11; i++) {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      statuses.push(res.status);
      last = await res.json();
    }
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(400));
    assert.equal(statuses[10], 429);
    assert.deepEqual(last, { error: 'Too many tries. Please wait and try again.', field: null });
  } finally {
    server.close();
  }
});
