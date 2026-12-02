// Certificates: status, PDF download and public verification (CERT-01, CERT-02, CERT-03). Zain.
//
// Same style as tickets/service.js: createCertificateService({ db, ... }) returns functions that give back
// a result or throw HttpError; routes/certificates.js sends the result. No Express in here, so tests need no server.
//
// Rules in short:
//   - Only the ticket's owner can ask about or download a certificate. Anyone else gets "Ticket not found" (404),
//     the same as for a ticket that does not exist, so ticket numbers cannot be probed.
//   - Eligible = checked in AND the event has ended (eligibility.js). Otherwise 409 with the reason in words.
//   - The certificate row (and its code) is created the FIRST time the owner downloads. After that every
//     download reuses it, so the code never changes, even if two downloads arrive at the same moment.
//   - Every download is written to the audit log as CERTIFICATE_ISSUED.
//   - Verification is public and gives the same answer for an unknown code and a malformed one.

const { HttpError } = require('../auth/errors');
const { certificateEligibility, eligibilityMessage, REASONS } = require('./eligibility');
const { generateCode, normalizeCode } = require('./code');
const { buildCertificatePdf, formatEventDate } = require('./pdf');

const MAX_CODE_TRIES = 5;
const INVALID = { status: 200, body: { valid: false } };

// A positive whole number, or null ("abc", "0", "-3", "1.5" are all refused).
function toId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function createCertificateService({
  db,
  audit = async () => {}, // from lib/audit.js; left out in tests
  ACTIONS = {},
  now = () => new Date(),
  makeCode = generateCode,
  buildPdf = buildCertificatePdf,
  verifyBaseUrl = '', // e.g. https://eventhive.vercel.app, used for the link printed on the PDF
}) {
  // An audit entry must never break the user's download (NFR-08).
  async function record(user, name, ticketId, details) {
    try {
      await audit(user.id, ACTIONS[name] || name, 'Ticket', ticketId, details);
    } catch (err) {
      console.error(`Audit write failed (${name}):`, err.message);
    }
  }

  async function loadOwnTicket(user, rawTicketId) {
    const id = toId(rawTicketId);
    const notFound = new HttpError(404, 'Ticket not found');
    if (!id) throw notFound;
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: {
        id: true,
        userId: true,
        status: true,
        checkedInAt: true,
        user: { select: { name: true } },
        event: {
          select: {
            title: true,
            startAt: true,
            endAt: true,
            city: { select: { name: true } },
            venue: { select: { name: true } },
          },
        },
      },
    });
    if (!ticket || ticket.userId !== user.id) throw notFound;
    return ticket;
  }

  function eligibilityOf(ticket) {
    // A ticket that is not BOOKED never counted as attended.
    if (ticket.status !== 'BOOKED') return { ok: false, reason: REASONS.NOT_CHECKED_IN };
    return certificateEligibility({ checkedInAt: ticket.checkedInAt, eventEndAt: ticket.event?.endAt, now: now() });
  }

  // One certificate per ticket. Safe when two requests arrive together: the database allows only one row per
  // ticket, so the loser of the race just reads the winner's row. A clash on the code itself (about 1 in 10^18)
  // gets a fresh code.
  async function getOrCreateCertificate(ticketId) {
    const existing = await db.certificate.findUnique({ where: { ticketId } });
    if (existing) return existing;

    let lastError;
    for (let attempt = 0; attempt < MAX_CODE_TRIES; attempt++) {
      try {
        return await db.certificate.create({ data: { ticketId, code: makeCode() } });
      } catch (err) {
        lastError = err;
        const winner = await db.certificate.findUnique({ where: { ticketId } });
        if (winner) return winner;
      }
    }
    throw lastError;
  }

  // GET /api/certificates/:ticketId/status  ->  { eligible, reason, message, code }
  async function status(user, rawTicketId) {
    const ticket = await loadOwnTicket(user, rawTicketId);
    const result = eligibilityOf(ticket);
    if (!result.ok) {
      return { status: 200, body: { eligible: false, reason: result.reason, message: eligibilityMessage(result), code: null } };
    }
    const cert = await db.certificate.findUnique({ where: { ticketId: ticket.id } });
    return { status: 200, body: { eligible: true, reason: null, message: '', code: cert ? cert.code : null } };
  }

  // GET /api/certificates/:ticketId  ->  { pdf, filename, code }  (routes/certificates.js sends the file)
  async function download(user, rawTicketId) {
    const ticket = await loadOwnTicket(user, rawTicketId);
    const result = eligibilityOf(ticket);
    if (!result.ok) throw new HttpError(409, eligibilityMessage(result));

    const cert = await getOrCreateCertificate(ticket.id);
    const pdf = await buildPdf({
      name: ticket.user.name,
      eventTitle: ticket.event.title,
      eventStartAt: ticket.event.startAt,
      venueName: ticket.event.venue?.name,
      cityName: ticket.event.city?.name,
      code: cert.code,
      verifyUrl: verifyBaseUrl ? `${verifyBaseUrl}/verify/${cert.code}` : undefined,
    });

    await record(user, 'CERTIFICATE_ISSUED', ticket.id, { code: cert.code });
    return { pdf, filename: `EventHive-certificate-${cert.code}.pdf`, code: cert.code };
  }

  // GET /api/certificates/verify/:code  (public)  ->  { valid: true, name, eventTitle, eventDate } or { valid: false }
  async function verify(rawCode) {
    const code = normalizeCode(rawCode);
    if (!code) return INVALID;

    const cert = await db.certificate.findUnique({
      where: { code },
      select: {
        code: true,
        ticket: {
          select: {
            user: { select: { name: true } },
            event: { select: { title: true, startAt: true } },
          },
        },
      },
    });
    if (!cert) return INVALID;

    const { user, event } = cert.ticket;
    return {
      status: 200,
      body: {
        valid: true,
        code: cert.code,
        name: user.name,
        eventTitle: event.title,
        eventDate: formatEventDate(event.startAt), // the PKT date, e.g. "7 December 2026"
      },
    };
  }

  return { status, download, verify };
}

module.exports = { createCertificateService };
