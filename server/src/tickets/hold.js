// Laiba (Sprint 2): the 10-minute seat hold for unpaid tickets (REGN-02, PAY-01).
//
// Booking a paid tier makes a PENDING ticket that holds a seat. If it is not paid within
// HOLD_MINUTES, the hold runs out: the ticket becomes CANCELLED and its payment FAILED, so the
// seat goes back on sale. There is no timer job: holds are released the next time anyone books
// that event, pays, or opens My tickets ("lazy" expiry), and the seat count never counts an
// expired hold anyway.

const HOLD_MINUTES = 10;
const HOLD_MS = HOLD_MINUTES * 60 * 1000;

// Holds made before this moment have run out.
function holdCutoff(now) {
  return new Date(new Date(now).getTime() - HOLD_MS);
}

// When this ticket's hold runs out (null if it isn't an unpaid ticket).
function holdEndsAt(ticket) {
  if (!ticket || ticket.status !== 'PENDING' || !ticket.createdAt) return null;
  return new Date(new Date(ticket.createdAt).getTime() + HOLD_MS);
}

function isHoldExpired(ticket, now) {
  const end = holdEndsAt(ticket);
  return Boolean(end && end <= new Date(now));
}

// Prisma "where" for tickets that hold a seat right now: paid/free BOOKED tickets,
// and PENDING tickets that are still inside their 10 minutes.
function holdsSeat(now) {
  return { OR: [{ status: 'BOOKED' }, { status: 'PENDING', createdAt: { gt: holdCutoff(now) } }] };
}

// Releases every run-out hold that matches `where` (e.g. { eventId } or { userId }).
// db can be the Prisma client or a transaction. Returns the ids that were released.
async function releaseExpiredHolds(db, where, now) {
  const stale = await db.ticket.findMany({
    where: { ...where, status: 'PENDING', createdAt: { lte: holdCutoff(now) } },
    select: { id: true },
  });
  const ids = stale.map((t) => t.id);
  if (!ids.length) return [];
  await db.ticket.updateMany({ where: { id: { in: ids }, status: 'PENDING' }, data: { status: 'CANCELLED' } });
  await db.payment.updateMany({ where: { ticketId: { in: ids }, status: 'PENDING' }, data: { status: 'FAILED' } });
  return ids;
}

const HOLD_EXPIRED_MESSAGE = `Your ${HOLD_MINUTES}-minute hold ran out before payment, so the seat was released. Book again from the event page.`;

module.exports = { HOLD_MINUTES, HOLD_MS, holdCutoff, holdEndsAt, isHoldExpired, holdsSeat, releaseExpiredHolds, HOLD_EXPIRED_MESSAGE };
