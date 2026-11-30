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

module.exports = {
  // { id, organizerId, title, startAt, endAt, status } or null
  findEvent: (id) =>
    prisma().event.findUnique({
      where: { id },
      select: { id: true, organizerId: true, title: true, startAt: true, endAt: true, status: true },
    }),

  // { id, eventId, checkedInAt, usable, holderName, tier } or null
  findTicket: async (id) => {
    const t = await prisma().ticket.findUnique({
      where: { id },
      include: { user: { select: { name: true } }, tier: { select: { type: true } } },
    });
    if (!t) return null;
    return {
      id: t.id,
      eventId: t.eventId,
      checkedInAt: t.checkedInAt,
      usable: t.status === USABLE_STATUS,
      holderName: t.user ? t.user.name : null,
      tier: t.tier ? t.tier.type : null,
    };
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
