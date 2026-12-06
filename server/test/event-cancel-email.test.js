// Laiba (Sprint 2): the "Event cancelled" email to every ticket holder.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createNotifier } = require('../src/notifications/notify');
const { templates } = require('../src/lib/emailTemplates');

const holder = (id, email, payment) => ({
  id,
  status: payment ? 'PENDING' : 'BOOKED',
  user: { name: `User ${id}`, email },
  tier: { type: 'VIP', price: 2000 },
  payment,
  event: { id: 7, title: 'Lahore Music Night', startAt: new Date('2026-12-20T14:00:00Z'), cancelReason: 'Venue flooded', venue: { name: 'Alhamra' }, city: { name: 'Lahore' } },
});

test('TC-CANCEL-EMAIL-01: every ticket holder gets one email; one failure does not stop the rest', async () => {
  const sent = [];
  const notifier = createNotifier({
    store: { findEventTicketHolders: async () => [holder(1, 'a@x.pk', { status: 'PAID' }), holder(2, 'b@x.pk', null), holder(3, 'c@x.pk', { status: 'PENDING' })] },
    sendEmail: async (template, to, data) => {
      sent.push({ template, to, reason: data.reason, paid: data.paid });
      return to === 'b@x.pk' ? { ok: false } : { ok: true };
    },
    log: { error() {} },
  });
  const result = await notifier.notifyEventCancelled(7);
  assert.deepEqual(result, { sent: 2, failed: 1 });
  assert.deepEqual(sent.map((m) => m.to), ['a@x.pk', 'b@x.pk', 'c@x.pk']);
  assert.ok(sent.every((m) => m.template === 'eventCancelled' && m.reason === 'Venue flooded'));
  assert.deepEqual(sent.map((m) => m.paid), [true, false, false]);
});

test('TC-CANCEL-EMAIL-02: the email names the event and shows the organizer\'s note', () => {
  const mail = templates.eventCancelled({ name: 'Ali', eventTitle: 'Lahore Music Night', when: 'Sun, 20 Dec 2026, 7:00 pm', reason: 'Venue flooded', paid: true });
  assert.equal(mail.subject, 'Event cancelled: Lahore Music Night');
  assert.match(mail.text, /Venue flooded/);
  assert.match(mail.text, /no real money/);
  assert.doesNotMatch(templates.eventCancelled({ eventTitle: 'X' }).text, /Organizer's note/);
});
