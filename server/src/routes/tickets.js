// Huzaifa: ticket APIs. Mounted at /api in app.js (these paths are full paths).
//
//   POST /api/events/:id/tickets  book a ticket    body { tierId }        -> 201 { ticket, paymentRequired }
//   POST /api/tickets/:id/pay     mock payment     (paid-tier tickets)    -> 200 { ticket, alreadyPaid }
//   GET  /api/tickets/mine        my tickets, newest first                -> 200 { tickets }
//
// Errors are always { error, field }. The logic is in src/tickets/service.js.
// Attendees cannot cancel tickets (client decision), so there is no cancel route.

const express = require('express');
const { handle } = require('../events/http');
const { requireAuth, requireVerified } = require('../middleware/auth');

const router = express.Router();

// Logged in (401) and email verified (403). Any role: attendees and organizers can book.
const verifiedUser = [requireAuth, requireVerified];

// The real service, created on first use so tests never load Prisma.
let service;
function tickets() {
  if (!service) {
    const db = require('../lib/prisma');
    const { audit, ACTIONS } = require('../lib/audit');
    const { notifyTicketBooked } = require('../notifications/notify');
    const { createTicketService } = require('../tickets/service');
    service = createTicketService({ db, audit, ACTIONS, notifyTicketBooked });
  }
  return service;
}

router.post('/events/:id/tickets', verifiedUser, handle((req) => tickets().book(req.user, req.params.id, req.body)));
router.post('/tickets/:id/pay', verifiedUser, handle((req) => tickets().pay(req.user, req.params.id)));
router.get('/tickets/mine', requireAuth, handle((req) => tickets().listMine(req.user)));

module.exports = router;
