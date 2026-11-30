// Who gets a certificate? (CERT-01, BR-24). Zain.
//
// A ticket is eligible only when BOTH are true:
//   1. it was checked in (the QR was scanned at the door), and
//   2. the event has ended (now is at or after the event's end time).
//
// This is a plain function with no database: pass in the two facts, get an answer.
//   const r = certificateEligibility({ checkedInAt: ticket.checkedInAt, eventEndAt: event.endAt });
//   if (!r.ok) -> r.reason is 'NOT_CHECKED_IN' or 'EVENT_NOT_ENDED'; eligibilityMessage(r) is the text to show.

const REASONS = Object.freeze({
  NOT_CHECKED_IN: 'NOT_CHECKED_IN',
  EVENT_NOT_ENDED: 'EVENT_NOT_ENDED',
});

const isValidDate = (value) => value != null && !Number.isNaN(new Date(value).getTime());

function certificateEligibility({ checkedInAt, eventEndAt, now = new Date() }) {
  // Checked first: someone who never checked in will never get a certificate,
  // so "wait until the event ends" would be misleading.
  if (!isValidDate(checkedInAt)) return { ok: false, reason: REASONS.NOT_CHECKED_IN };

  // No end time (should not happen for a published event) counts as "not ended": never hand out early.
  if (!isValidDate(eventEndAt)) return { ok: false, reason: REASONS.EVENT_NOT_ENDED };

  if (new Date(now).getTime() < new Date(eventEndAt).getTime()) {
    return { ok: false, reason: REASONS.EVENT_NOT_ENDED };
  }
  return { ok: true };
}

function eligibilityMessage(result) {
  if (result.ok) return '';
  if (result.reason === REASONS.NOT_CHECKED_IN) {
    return 'Certificates are only for attendees who checked in at the event.';
  }
  return 'Your certificate will be ready after the event ends.';
}

module.exports = { REASONS, certificateEligibility, eligibilityMessage };
