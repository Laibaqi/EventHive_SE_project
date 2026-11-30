// Ushna: QR check-in (Sprint 2).
//   POST /api/checkin { eventId, token }  organizer of that event
//     200 { checkedIn: true, ticket: { id, holderName, tier, checkedInAt } }
//     400 fake/other-event code, unusable ticket, outside the check-in window
//     403 not this event's organizer · 404 event or ticket not found · 409 already checked in
// Errors are always { error, field }. The logic is in src/checkin/service.js.

const express = require('express');
const { handle, organizerOnly } = require('../events/http');

let service;
function checkin() {
  if (!service) {
    const { createCheckinService } = require('../checkin/service');
    const store = require('../checkin/store');
    const { audit, ACTIONS } = require('../lib/audit');
    const { verifyTicket, qrMessage } = require('../lib/qr');
    service = createCheckinService({ store, audit, ACTIONS, verifyTicket, qrMessage });
  }
  return service;
}

const router = express.Router();
router.post('/', organizerOnly, handle((req) => checkin().checkIn(req.user, req.body)));

module.exports = router;
