// The "Download certificate" link shown in My tickets (Laiba's dashboard reads ticket.certificate.url).
// The link is a page of the website (/certificates/<ticketId>), not the PDF itself: a plain link cannot
// carry the login token, so that page fetches the PDF with the token and saves it.
const { certificateEligibility } = require('./eligibility');

function certificateLink(ticket, now = new Date()) {
  if (!ticket || ticket.status !== 'BOOKED') return null;
  const result = certificateEligibility({ checkedInAt: ticket.checkedInAt, eventEndAt: ticket.event?.endAt, now });
  return result.ok ? { url: `/certificates/${ticket.id}` } : null;
}

module.exports = { certificateLink };
