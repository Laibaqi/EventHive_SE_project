// Certificates: service, routes and the My tickets link (TC-CERT-01 to TC-CERT-03).
// Uses an in-memory fake of the database, like the other service tests; no server or Prisma needed.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { createCertificateService } = require('../src/certificates/service');
const { certificateLink } = require('../src/certificates/link');
const { createVerifyLimiter } = require('../src/certificates/limit');
const { createCertificateRouter } = require('../src/routes/certificates');
const { createTicketService } = require('../src/tickets/service');
const errorHandler = require('../src/middleware/error');

// ---- fake data ----
const NOW = new Date('2026-12-08T10:00:00+05:00');
const ENDED = new Date('2026-12-07T18:00:00+05:00');
const FUTURE_END = new Date('2026-12-09T18:00:00+05:00');
const CHECKED_IN = new Date('2026-12-07T15:00:00+05:00');

const tick = () => new Promise((resolve) => setImmediate(resolve));

let tickets, certs, audits;

function ticket(id, overrides = {}) {
  return {
    id,
    userId: 1,
    status: 'BOOKED',
    checkedInAt: CHECKED_IN,
    user: { name: 'Sara Khan' },
    event: { title: 'Tech Talk', startAt: new Date('2026-12-07T15:00:00+05:00'), endAt: ENDED, city: { name: 'Karachi' }, venue: { name: 'IBA Main Campus' } },
    ...overrides,
  };
}

// Same unique rules as the real table: one certificate per ticket, one per code.
const fakeDb = {
  ticket: {
    async findUnique({ where }) {
      await tick();
      return tickets.find((t) => t.id === where.id) ?? null;
    },
  },
  certificate: {
    async findUnique({ where }) {
      await tick();
      const row = where.ticketId != null ? certs.find((c) => c.ticketId === where.ticketId) : certs.find((c) => c.code === where.code);
      if (!row) return null;
      const t = tickets.find((x) => x.id === row.ticketId);
      return { ...row, ticket: { user: t.user, event: t.event } };
    },
    async create({ data }) {
      await tick();
      if (certs.some((c) => c.ticketId === data.ticketId || c.code === data.code)) {
        throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
      }
      const row = { id: certs.length + 1, issuedAt: new Date(), ...data };
      certs.push(row);
      return row;
    },
  },
};

const ACTIONS = { CERTIFICATE_ISSUED: 'CERTIFICATE_ISSUED' };
const makeService = (extra = {}) =>
  createCertificateService({ db: fakeDb, audit: async (...args) => audits.push(args), ACTIONS, now: () => NOW, ...extra });

const OWNER = { id: 1 };
const rejects = (promise, status, message) =>
  assert.rejects(promise, (e) => {
    assert.equal(e.status, status);
    if (message) assert.match(e.message, message);
    return true;
  });

beforeEach(() => {
  tickets = [ticket(10)];
  certs = [];
  audits = [];
});

// ---- download ----
test('TC-CERT-02: the owner of an eligible ticket gets a PDF with the code, and it is audited', async () => {
  const out = await makeService({ verifyBaseUrl: 'https://eventhive.example' }).download(OWNER, '10');
  assert.equal(out.pdf.subarray(0, 5).toString(), '%PDF-');
  assert.match(out.code, /^EH-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(out.filename, `EventHive-certificate-${out.code}.pdf`);
  assert.equal(certs.length, 1);
  assert.deepEqual(audits, [[1, 'CERTIFICATE_ISSUED', 'Ticket', 10, { code: out.code }]]);
});

test('the PDF shows the holder, event, venue and code from the database', async () => {
  let given;
  const service = makeService({ buildPdf: async (data) => { given = data; return Buffer.from('%PDF-fake'); }, verifyBaseUrl: 'https://eventhive.example' });
  const out = await service.download(OWNER, 10);
  assert.deepEqual(given, {
    name: 'Sara Khan',
    eventTitle: 'Tech Talk',
    eventStartAt: tickets[0].event.startAt,
    venueName: 'IBA Main Campus',
    cityName: 'Karachi',
    code: out.code,
    verifyUrl: `https://eventhive.example/verify/${out.code}`,
  });
});

test('TC-CERT-01: downloading again gives the SAME code, one row, and one audit entry per download', async () => {
  const service = makeService();
  const first = await service.download(OWNER, '10');
  const second = await service.download(OWNER, '10');
  assert.equal(second.code, first.code);
  assert.equal(certs.length, 1);
  assert.equal(audits.length, 2);
});

test('five downloads at the same moment: one certificate, one code (CERT-01 under a race)', async () => {
  const service = makeService();
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => service.download(OWNER, '10')));
  assert.equal(certs.length, 1);
  assert.equal(new Set(results.map((r) => r.code)).size, 1);
  assert.equal(certs[0].code, results[0].code);
});

test('a code clash with another certificate gets a fresh code', async () => {
  tickets.push(ticket(11));
  const codes = ['EH-AAAA-AAAA-AAAA', 'EH-AAAA-AAAA-AAAA', 'EH-BBBB-BBBB-BBBB'];
  const service = makeService({ makeCode: () => codes.shift() });
  const a = await service.download(OWNER, '10');
  const b = await service.download(OWNER, '11');
  assert.equal(a.code, 'EH-AAAA-AAAA-AAAA');
  assert.equal(b.code, 'EH-BBBB-BBBB-BBBB');
});

test('if a unique code can never be found, it gives up after 5 tries with an error (not a loop)', async () => {
  tickets.push(ticket(11));
  let calls = 0;
  const service = makeService({ makeCode: () => { calls += 1; return 'EH-AAAA-AAAA-AAAA'; } });
  await service.download(OWNER, '10');
  calls = 0;
  await assert.rejects(service.download(OWNER, '11'), /Unique constraint/);
  assert.equal(calls, 5);
});

test('TC-CERT-01: never checked in -> 409 with the reason, no certificate made', async () => {
  tickets = [ticket(10, { checkedInAt: null })];
  await rejects(makeService().download(OWNER, '10'), 409, /only for attendees who checked in/);
  assert.equal(certs.length, 0);
  assert.equal(audits.length, 0);
});

test('TC-CERT-01: checked in but the event has not ended -> 409 "ready after the event ends"', async () => {
  tickets = [ticket(10, { event: { ...ticket(10).event, endAt: FUTURE_END } })];
  await rejects(makeService().download(OWNER, '10'), 409, /after the event ends/);
  assert.equal(certs.length, 0);
});

test('a ticket that is not BOOKED (e.g. unpaid) never gets a certificate', async () => {
  tickets = [ticket(10, { status: 'PENDING' })];
  await rejects(makeService().download(OWNER, '10'), 409);
});

test('TC-CERT-02: another user\'s ticket is "not found" (same as a missing ticket)', async () => {
  const service = makeService();
  await rejects(service.download({ id: 2 }, '10'), 404, /Ticket not found/);
  await rejects(service.download(OWNER, '999'), 404, /Ticket not found/);
  await rejects(service.status({ id: 2 }, '10'), 404);
});

test('ticket ids that are not positive whole numbers are refused', async () => {
  const service = makeService();
  for (const bad of ['abc', '0', '-1', '1.5', '', 'NaN', '1e999', undefined, null]) {
    await rejects(service.download(OWNER, bad), 404);
  }
});

test('a failing audit write does not break the download (NFR-08)', async () => {
  const original = console.error;
  console.error = () => {};
  try {
    const service = makeService({ audit: async () => { throw new Error('audit down'); } });
    const out = await service.download(OWNER, '10');
    assert.equal(out.pdf.subarray(0, 5).toString(), '%PDF-');
  } finally {
    console.error = original;
  }
});

// ---- status ----
test('status: eligible before any download has code null, then the code', async () => {
  const service = makeService();
  assert.deepEqual((await service.status(OWNER, '10')).body, { eligible: true, reason: null, message: '', code: null });
  const { code } = await service.download(OWNER, '10');
  assert.equal((await service.status(OWNER, '10')).body.code, code);
});

test('status: not eligible gives the reason and a message', async () => {
  tickets = [ticket(10, { checkedInAt: null })];
  const { body } = await makeService().status(OWNER, '10');
  assert.equal(body.eligible, false);
  assert.equal(body.reason, 'NOT_CHECKED_IN');
  assert.match(body.message, /checked in/);
  assert.equal(body.code, null);
});

// ---- verify (public) ----
test('TC-CERT-03: a real code is valid and shows name, event and PKT date', async () => {
  const service = makeService();
  const { code } = await service.download(OWNER, '10');
  const out = await service.verify(code);
  assert.equal(out.status, 200);
  assert.deepEqual(out.body, { valid: true, code, name: 'Sara Khan', eventTitle: 'Tech Talk', eventDate: '7 December 2026' });
});

test('TC-CERT-03: lower case, spaces and a missing EH still verify', async () => {
  const service = makeService();
  const { code } = await service.download(OWNER, '10');
  const typed = code.toLowerCase().replace(/-/g, ' ').replace('eh ', '');
  assert.equal((await service.verify(typed)).body.valid, true);
});

test('TC-CERT-03: an unknown code, a malformed code and junk all give the exact same answer', async () => {
  const service = makeService();
  await service.download(OWNER, '10');
  const answers = [];
  for (const input of ['EH-ZZZZ-ZZZZ-ZZZZ', 'nonsense', '', "' OR 1=1 --", 'A'.repeat(500), undefined, null]) answers.push(await service.verify(input));
  for (const a of answers) assert.deepEqual(a, { status: 200, body: { valid: false } });
});

test('verify shows only name, event and date: no email, user id or ticket id', async () => {
  const service = makeService();
  const { code } = await service.download(OWNER, '10');
  const body = (await service.verify(code)).body;
  assert.deepEqual(Object.keys(body).sort(), ['code', 'eventDate', 'eventTitle', 'name', 'valid']);
});

// ---- My tickets link (Laiba's dashboard reads ticket.certificate.url) ----
test('certificateLink: a link only when checked in and the event has ended', () => {
  assert.deepEqual(certificateLink(ticket(10), NOW), { url: '/certificates/10' });
  assert.equal(certificateLink(ticket(10, { checkedInAt: null }), NOW), null);
  assert.equal(certificateLink(ticket(10, { event: { ...ticket(10).event, endAt: FUTURE_END } }), NOW), null);
  assert.equal(certificateLink(ticket(10, { status: 'PENDING' }), NOW), null);
  assert.equal(certificateLink(null, NOW), null);
});

test('GET /api/tickets/mine: each ticket carries certificate: { url } or null, other fields unchanged', async () => {
  const rows = [ticket(10), ticket(11, { checkedInAt: null })];
  const service = createTicketService({ db: { ticket: { findMany: async () => rows } }, now: () => NOW });
  const { status, body } = await service.listMine({ id: 1 });
  assert.equal(status, 200);
  assert.deepEqual(body.tickets[0].certificate, { url: '/certificates/10' });
  assert.equal(body.tickets[1].certificate, null);
  assert.equal(body.tickets[0].id, 10);
  assert.equal(body.tickets[0].user.name, 'Sara Khan');
});

// ---- routes ----
async function withApp(options, fn) {
  const app = express();
  const stubAuth = (req, res, next) => { req.user = { id: 1 }; next(); };
  app.use('/api/certificates', createCertificateRouter({ auth: stubAuth, ...options }));
  app.use(errorHandler);
  const server = app.listen(0);
  try { await fn(`http://127.0.0.1:${server.address().port}/api/certificates`); } finally { server.close(); }
}

test('route: the PDF comes back with the right headers and a real PDF body', async () => {
  const service = makeService();
  await withApp({ getService: () => service }, async (base) => {
    const res = await fetch(`${base}/10`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="EventHive-certificate-EH-[A-Z2-9-]+\.pdf"$/);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    assert.equal(Number(res.headers.get('content-length')), bytes.length);
  });
});

test('route: not eligible is a JSON 409 in the team format, not a file', async () => {
  tickets = [ticket(10, { checkedInAt: null })];
  await withApp({ getService: () => makeService() }, async (base) => {
    const res = await fetch(`${base}/10`);
    assert.equal(res.status, 409);
    assert.match(res.headers.get('content-type'), /json/);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['error', 'field']);
    assert.equal(body.field, null);
  });
});

test('route: someone else\'s ticket is a JSON 404', async () => {
  const service = makeService();
  const asOther = (req, res, next) => { req.user = { id: 2 }; next(); };
  await withApp({ getService: () => service, auth: asOther }, async (base) => {
    const res = await fetch(`${base}/10`);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'Ticket not found', field: null });
  });
});

test('route: status is JSON', async () => {
  const service = makeService();
  await withApp({ getService: () => service }, async (base) => {
    const res = await fetch(`${base}/10/status`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).eligible, true);
  });
});

test('route: verify needs NO login, even when the login check would refuse everything', async () => {
  const service = makeService();
  const { code } = await service.download(OWNER, '10');
  const refuseAll = (req, res) => res.status(401).json({ error: 'Please log in', field: null });
  await withApp({ getService: () => service, auth: refuseAll }, async (base) => {
    const ok = await fetch(`${base}/verify/${code}`);
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).valid, true);
    const unknown = await fetch(`${base}/verify/EH-ZZZZ-ZZZZ-ZZZZ`);
    assert.deepEqual(await unknown.json(), { valid: false });
    const protectedRoute = await fetch(`${base}/10`);
    assert.equal(protectedRoute.status, 401); // the other two routes still need login
  });
});

test('route: verify is rate limited (429 in the team format)', async () => {
  const service = makeService();
  await withApp({ getService: () => service, limiter: createVerifyLimiter({ limit: 3 }) }, async (base) => {
    for (let i = 0; i < 3; i++) assert.equal((await fetch(`${base}/verify/EH-ZZZZ-ZZZZ-ZZZZ`)).status, 200);
    const res = await fetch(`${base}/verify/EH-ZZZZ-ZZZZ-ZZZZ`);
    assert.equal(res.status, 429);
    assert.deepEqual(await res.json(), { error: 'Too many tries. Please wait and try again.', field: null });
  });
});

test('route: an unexpected error is a plain 500 with no details', async () => {
  const broken = { download: async () => { throw new Error('secret detail'); }, status: async () => ({}), verify: async () => ({}) };
  const original = console.error;
  console.error = () => {};
  try {
    await withApp({ getService: () => broken }, async (base) => {
      const res = await fetch(`${base}/10`);
      const text = await res.text();
      assert.equal(res.status, 500);
      assert.ok(!text.includes('secret detail'));
    });
  } finally {
    console.error = original;
  }
});
