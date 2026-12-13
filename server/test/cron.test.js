// Run: npm test. The reminder-sweep endpoint that an external pinger calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { createCronRouter } = require('../src/routes/cron');

const SECRET = 'x'.repeat(40);

async function call(path, { headers = {}, method = 'GET', runSweep } = {}) {
  const app = express();
  app.use('/api/cron', createCronRouter({ runSweep }));
  const server = app.listen(0);
  try {
    const { port } = server.address();
    return await new Promise((resolve, reject) => {
      const req = http.request({ port, path, method, headers }, (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body || 'null') }));
      });
      req.on('error', reject);
      req.end();
    });
  } finally {
    server.close();
  }
}

test('cron route is off (404) when CRON_SECRET is not set', async () => {
  delete process.env.CRON_SECRET;
  let ran = false;
  const r = await call('/api/cron/reminders?key=anything', { runSweep: async () => { ran = true; return {}; } });
  assert.equal(r.status, 404);
  assert.equal(ran, false);
});

test('cron route rejects a wrong or missing secret', async () => {
  process.env.CRON_SECRET = SECRET;
  let ran = false;
  const runSweep = async () => { ran = true; return {}; };
  assert.equal((await call('/api/cron/reminders', { runSweep })).status, 401);
  assert.equal((await call('/api/cron/reminders?key=wrong', { runSweep })).status, 401);
  assert.equal(ran, false);
});

test('cron route runs the sweep with the right secret (header or ?key=)', async () => {
  process.env.CRON_SECRET = SECRET;
  let runs = 0;
  const runSweep = async () => { runs++; return { checked: 3, sent: 2, failed: 1 }; };
  const a = await call('/api/cron/reminders', { headers: { 'x-cron-secret': SECRET }, runSweep });
  assert.equal(a.status, 200);
  assert.deepEqual(a.body, { ok: true, checked: 3, sent: 2, failed: 1 });
  const b = await call(`/api/cron/reminders?key=${SECRET}`, { method: 'POST', runSweep });
  assert.equal(b.status, 200);
  assert.equal(runs, 2);
  delete process.env.CRON_SECRET;
});
