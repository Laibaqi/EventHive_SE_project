// Certificates, the parts with no database: eligibility rule, verification codes, PDF.
// (TC-CERT-01 rule, NFR-21 automated test of the certificate eligibility rule.)
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { REASONS, certificateEligibility, eligibilityMessage } = require('../src/certificates/eligibility');
const { ALPHABET, generateCode, normalizeCode } = require('../src/certificates/code');
const { buildCertificatePdf, formatEventDate, latin1Safe } = require('../src/certificates/pdf');

// ---------------- eligibility ----------------
const END = new Date('2026-12-07T18:00:00+05:00');
const CHECKED_IN = new Date('2026-12-07T15:30:00+05:00');
const at = (iso) => new Date(iso);

test('checked in and event ended -> eligible', () => {
  const r = certificateEligibility({ checkedInAt: CHECKED_IN, eventEndAt: END, now: at('2026-12-07T19:00:00+05:00') });
  assert.deepEqual(r, { ok: true });
  assert.equal(eligibilityMessage(r), '');
});

test('never checked in -> NOT_CHECKED_IN, even long after the event', () => {
  for (const checkedInAt of [null, undefined, 'not a date']) {
    const r = certificateEligibility({ checkedInAt, eventEndAt: END, now: at('2027-01-01T00:00:00Z') });
    assert.deepEqual(r, { ok: false, reason: REASONS.NOT_CHECKED_IN });
  }
  assert.match(eligibilityMessage({ ok: false, reason: REASONS.NOT_CHECKED_IN }), /checked in/);
});

test('checked in but event still running -> EVENT_NOT_ENDED', () => {
  const r = certificateEligibility({ checkedInAt: CHECKED_IN, eventEndAt: END, now: at('2026-12-07T17:59:59+05:00') });
  assert.deepEqual(r, { ok: false, reason: REASONS.EVENT_NOT_ENDED });
  assert.match(eligibilityMessage(r), /after the event ends/);
});

test('boundary: exactly at the end time is eligible, one second before is not', () => {
  assert.equal(certificateEligibility({ checkedInAt: CHECKED_IN, eventEndAt: END, now: END }).ok, true);
  assert.equal(certificateEligibility({ checkedInAt: CHECKED_IN, eventEndAt: END, now: new Date(END.getTime() - 1000) }).ok, false);
});

test('never checked in is reported before "event not ended"', () => {
  const r = certificateEligibility({ checkedInAt: null, eventEndAt: END, now: at('2026-12-07T12:00:00+05:00') });
  assert.equal(r.reason, REASONS.NOT_CHECKED_IN);
});

test('no end time on the event -> not eligible (never early)', () => {
  const r = certificateEligibility({ checkedInAt: CHECKED_IN, eventEndAt: null, now: at('2030-01-01T00:00:00Z') });
  assert.deepEqual(r, { ok: false, reason: REASONS.EVENT_NOT_ENDED });
});

test('accepts ISO strings as well as Date objects (database drivers and JSON)', () => {
  const r = certificateEligibility({ checkedInAt: '2026-12-07T10:30:00.000Z', eventEndAt: '2026-12-07T13:00:00.000Z', now: new Date('2026-12-08T00:00:00Z') });
  assert.equal(r.ok, true);
});

// ---------------- codes ----------------
test('generated codes look like EH-XXXX-XXXX-XXXX and use only readable characters', () => {
  for (let i = 0; i < 500; i++) {
    const code = generateCode();
    assert.match(code, /^EH-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.ok(!/[01OI]/.test(code.slice(3)), `confusing character in ${code}`);
  }
  assert.equal(ALPHABET.length, 32);
});

test('generated codes do not repeat (5,000 in a row)', () => {
  const seen = new Set();
  for (let i = 0; i < 5000; i++) seen.add(generateCode());
  assert.equal(seen.size, 5000);
});

test('every character of the alphabet gets used (no stuck or biased picking)', () => {
  const used = new Set();
  for (let i = 0; i < 2000; i++) for (const ch of generateCode().slice(3).replace(/-/g, '')) used.add(ch);
  assert.equal(used.size, ALPHABET.length);
});

test('normalizeCode: the canonical code comes back unchanged', () => {
  assert.equal(normalizeCode('EH-7K3M-Q9XA-4WTD'), 'EH-7K3M-Q9XA-4WTD');
});

test('normalizeCode: lower case, spaces, hyphens missing, and without the EH start', () => {
  const want = 'EH-7K3M-Q9XA-4WTD';
  for (const typed of ['eh-7k3m-q9xa-4wtd', '  EH 7K3M Q9XA 4WTD  ', 'EH7K3MQ9XA4WTD', '7K3M-Q9XA-4WTD', '7k3mq9xa4wtd', 'EH–7K3M–Q9XA–4WTD']) {
    assert.equal(normalizeCode(typed), want, `typed: ${typed}`);
  }
});

test('normalizeCode: invisible pasted characters are ignored', () => {
  assert.equal(normalizeCode('EH-7K3M\u200B-Q9XA\u00A0-4WTD\uFEFF'), 'EH-7K3M-Q9XA-4WTD');
});

test('normalizeCode: junk gives null (so unknown and malformed codes can get the same answer)', () => {
  const bad = ['', '   ', 'hello', 'EH-7K3M-Q9XA', 'EH-7K3M-Q9XA-4WTD-XXXX', 'EH-0000-1111-OOOO', '../../etc/passwd', "' OR 1=1 --", 'A'.repeat(500), null, undefined, 12345, {}, []];
  for (const input of bad) assert.equal(normalizeCode(input), null, `input: ${String(input).slice(0, 30)}`);
});

test('a generated code survives normalizeCode unchanged', () => {
  for (let i = 0; i < 200; i++) {
    const code = generateCode();
    assert.equal(normalizeCode(code), code);
    assert.equal(normalizeCode(code.toLowerCase().replace(/-/g, ' ')), code);
  }
});

// ---------------- PDF ----------------
const SAMPLE = {
  name: 'Sara Khan',
  eventTitle: 'Tech Talk: Building with AI',
  eventStartAt: '2026-12-07T10:00:00+05:00',
  venueName: 'IBA Main Campus',
  cityName: 'Karachi',
  code: 'EH-7K3M-Q9XA-4WTD',
  verifyUrl: 'https://eventhive.example/verify/EH-7K3M-Q9XA-4WTD',
};

// With compress:false the page text sits in the file as hex strings inside the content streams;
// read those back as plain text. (The file also has a random ID in its trailer, which is skipped.)
const textOf = (buf) =>
  [...buf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)endstream/g)]
    .flatMap((stream) => [...stream[1].matchAll(/<([0-9a-fA-F]+)>/g)])
    .map((m) => Buffer.from(m[1], 'hex').toString('latin1'))
    .join('');
const pagesOf = (buf) => (buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length;

test('PDF: a valid one-page PDF file', async () => {
  const pdf = await buildCertificatePdf(SAMPLE);
  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.match(pdf.subarray(-10).toString(), /%%EOF/);
  assert.ok(pdf.length > 1000);
  assert.equal(pagesOf(await buildCertificatePdf({ ...SAMPLE, compress: false })), 1);
});

test('PDF: shows name, event, date in PKT, venue, city and the verification code (CERT-02)', async () => {
  const text = textOf(await buildCertificatePdf({ ...SAMPLE, compress: false }));
  for (const expected of ['Certificate of Attendance', 'Sara Khan', 'Tech Talk: Building with AI', '7 December 2026', 'IBA Main Campus', 'Karachi', 'EH-7K3M-Q9XA-4WTD', 'eventhive.example/verify/EH-7K3M-Q9XA-4WTD']) {
    assert.ok(text.includes(expected), `missing: ${expected}`);
  }
});

test('PDF: the date is the PKT date, not the UTC date', () => {
  // 01:00 on 8 Dec in Karachi is still 7 Dec in UTC.
  assert.equal(formatEventDate('2026-12-08T01:00:00+05:00'), '8 December 2026');
  assert.equal(formatEventDate('2026-12-07T20:30:00Z'), '8 December 2026');
});

test('PDF: the same inputs give the same code text every time (a download never changes the code)', async () => {
  const a = textOf(await buildCertificatePdf({ ...SAMPLE, compress: false }));
  const b = textOf(await buildCertificatePdf({ ...SAMPLE, compress: false }));
  assert.equal(a, b);
});

test('PDF: longest allowed inputs still fit on one page (80-char name, 100-char title)', async () => {
  const pdf = await buildCertificatePdf({
    ...SAMPLE,
    name: 'A'.repeat(40) + ' ' + 'B'.repeat(39),
    eventTitle: 'Very long event title '.repeat(5).slice(0, 100),
    venueName: 'V'.repeat(60),
    compress: false,
  });
  assert.equal(pagesOf(pdf), 1);
  assert.match(pdf.subarray(-10).toString(), /%%EOF/);
});

test('PDF: names with other scripts or emoji do not break the file (shown as ?)', async () => {
  const pdf = await buildCertificatePdf({ ...SAMPLE, name: 'سارہ خان 🎉', compress: false });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(textOf(pdf).includes('?'));
  assert.equal(latin1Safe('Zoë O\u2019Brien'), 'Zoë O?Brien'); // curly apostrophe is outside Latin-1
});

test('PDF: line breaks in a name or title cannot add extra lines', () => {
  assert.equal(latin1Safe('Sara\nKhan\r\n'), 'Sara Khan');
});

test('PDF: works without a verify link or venue', async () => {
  const pdf = await buildCertificatePdf({ name: 'Sara Khan', eventTitle: 'Tech Talk', eventStartAt: SAMPLE.eventStartAt, code: SAMPLE.code, compress: false });
  const text = textOf(pdf);
  assert.ok(text.includes('EH-7K3M-Q9XA-4WTD'));
  assert.ok(!text.includes('Verify this certificate'));
});
