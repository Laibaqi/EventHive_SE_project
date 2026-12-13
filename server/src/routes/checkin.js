// Ushna: QR check-in (Sprint 2).
//   POST /api/checkin { eventId, token }  organizer of that event
//     token = the QR's signed text, or the 6-character ticket code typed by hand (e.g. K7M3QX)
//     200 { checkedIn: true, ticket: { id, holderName, tier, shortCode, eventTitle, checkedInAt } }
//     400 fake/other-event code, unusable ticket, outside the check-in window
//     403 not this event's organizer · 404 event or ticket not found · 409 already checked in
// Errors are always { error, field }. The logic is in src/checkin/service.js.
// The attendee list (GET /api/events/:id/attendees) is in routes/events.js.

const express = require('express');
const { handle, organizerOnly } = require('../events/http');
const checkinService = require('../checkin/live');

const router = express.Router();
router.post('/', organizerOnly, handle((req) => checkinService().checkIn(req.user, req.body)));

module.exports = router;
