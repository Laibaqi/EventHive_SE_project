// Ushna: the database part of check-in, kept in ONE small file.
// Everything else (service.js) works with the plain objects returned here, so when
// Huzaifa's Ticket table is merged, only this file may need its field names adjusted.
//
// CHECK against Huzaifa's schema once merged:
//   - model name `ticket`, fields `eventId`, `checkedInAt`, `status`
//   - status values: Huzaifa's card says TicketStatus = PENDING, BOOKED, CANCELLED; only BOOKED can check in
//   - relations to the buyer (`user` with `name`) and the tier (`tier` with `type`)

const prisma = () => require('../lib/prisma');

const USABLE_STATUS = 'BOOKED';
const HOLDER = { user: { select: { name: true } }, tier: { select: { type: true } } };

function toCheckinTicket(t) {
  if (!t) return null;
  return {
    id: t.id,
    eventId: t.eventId,
    checkedInAt: t.checkedInAt,
    usable: t.status === USABLE_STATUS,
    holderName: t.user ? t.user.name : null,
    tier: t.tier ? t.tier.type : null,
    shortCode: t.shortCode || null,
  };
}

module.exports = {
  // { id, organizerId, title, startAt, endAt, status } or null
  findEvent: (id) =>
    prisma().event.findUnique({
      where: { id },
      select: { id: true, organizerId: true, title: true, startAt: true, endAt: true, status: true },
    }),

  // { id, eventId, checkedInAt, usable, holderName, tier, shortCode } or null
  findTicket: async (id) => toCheckinTicket(await prisma().ticket.findUnique({ where: { id }, include: HOLDER })),

  // The same, found by the 6-character ticket code typed at the door (e.g. 'K7M3QX').
  findTicketByCode: async (shortCode) =>
    toCheckinTicket(await prisma().ticket.findUnique({ where: { shortCode }, include: HOLDER })),

  // Booked tickets for one event, A to Z by buyer name:
  // [{ id, holderName, holderEmail, tier, checkedInAt }]
  listAttendees: async (eventId) => {
    const rows = await prisma().ticket.findMany({
      where: { eventId, status: USABLE_STATUS },
      include: { user: { select: { name: true, email: true } }, tier: { select: { type: true } } },
      orderBy: [{ user: { name: 'asc' } }, { id: 'asc' }],
    });
    return rows.map((t) => ({
      id: t.id,
      holderName: t.user ? t.user.name : null,
      holderEmail: t.user ? t.user.email : null,
      tier: t.tier ? t.tier.type : null,
      checkedInAt: t.checkedInAt,
    }));
  },

  // Marks the ticket used ONLY if nobody has yet (atomic, so two quick scans can't both pass).
  // Returns true if this call did the check-in.
  markCheckedIn: async (id, at) => {
    const { count } = await prisma().ticket.updateMany({
      where: { id, checkedInAt: null },
      data: { checkedInAt: at },
    });
    return count === 1;
  },
};
