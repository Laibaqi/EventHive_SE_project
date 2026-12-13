// GET or POST /api/cron/reminders  — runs the reminder email sweep once.
//
// Why: on Railway's free plan the service sleeps when nobody uses it, and the
// 15-minute timer in notifications/notify.js stops with it. A free pinger
// (e.g. cron-job.org) calls this URL every 5 minutes, which wakes the service
// and sends any due reminders. The in-app timer still runs as well; a ticket's
// reminder is "claimed" before sending, so the two never send it twice.
//
// Protected by CRON_SECRET (32+ characters). Send it as the header
// "x-cron-secret: <secret>" or as ?key=<secret>. Without CRON_SECRET set,
// the route answers 404, so nothing changes until you turn it on.

const crypto = require('crypto');
const express = require('express');

function sameSecret(given, expected) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// runSweep is passed in by the tests; the real one is loaded on first use.
function createCronRouter({ runSweep } = {}) {
  const router = express.Router();
  const sweep = runSweep || ((...args) => require('../notifications/notify').sendDueReminders(...args));

  router.all('/reminders', async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Use GET or POST', field: null });

    const expected = process.env.CRON_SECRET;
    if (!expected || expected.length < 32) return res.status(404).json({ error: 'Not found', field: null });

    const given = req.get('x-cron-secret') || req.query.key;
    if (!sameSecret(given, expected)) return res.status(401).json({ error: 'Wrong or missing cron secret', field: null });

    try {
      const r = await sweep();
      if (r.sent || r.failed) console.log(`[reminders/cron] checked ${r.checked}, sent ${r.sent}, failed ${r.failed}`);
      return res.json({ ok: !r.error, ...r });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = createCronRouter();
module.exports.createCronRouter = createCronRouter;
