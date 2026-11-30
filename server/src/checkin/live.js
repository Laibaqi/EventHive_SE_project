// Ushna: the real check-in service (Prisma, audit, QR), created on first use so tests never load Prisma.
// Used by routes/checkin.js (POST /api/checkin) and routes/events.js (GET /api/events/:id/attendees).
let service;

module.exports = function checkinService() {
  if (!service) {
    const { createCheckinService } = require('./service');
    const store = require('./store');
    const { audit, ACTIONS } = require('../lib/audit');
    const { verifyTicket, qrMessage } = require('../lib/qr');
    service = createCheckinService({ store, audit, ACTIONS, verifyTicket, qrMessage });
  }
  return service;
};
