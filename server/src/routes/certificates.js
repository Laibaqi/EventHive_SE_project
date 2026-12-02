// Zain: certificate APIs (CERT-01 to CERT-03). Mounted at /api/certificates in app.js.
//
//   GET /api/certificates/verify/:code    PUBLIC (no login)    -> 200 { valid: true, name, eventTitle, eventDate }
//                                                                 or 200 { valid: false }
//   GET /api/certificates/:ticketId/status  login, own ticket  -> 200 { eligible, reason, message, code }
//   GET /api/certificates/:ticketId         login, own ticket  -> 200 the PDF file
//                                                                 (409 if not checked in / event not ended yet)
//
// Errors are always { error, field }. The logic is in src/certificates/service.js.

const express = require('express');
const { HttpError } = require('../auth/errors');
const { handle } = require('../events/http');
const { requireAuth, requireVerified } = require('../middleware/auth');
const { verifyLimiter } = require('../certificates/limit');

// getService and the auth checks are parameters only so tests can replace them.
function createCertificateRouter({ getService, auth = [requireAuth, requireVerified], limiter = verifyLimiter }) {
  const router = express.Router();

  router.get('/verify/:code', limiter, handle((req) => getService().verify(req.params.code)));

  router.get('/:ticketId/status', auth, handle((req) => getService().status(req.user, req.params.ticketId)));

  router.get('/:ticketId', auth, async (req, res, next) => {
    try {
      const { pdf, filename } = await getService().download(req.user, req.params.ticketId);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(pdf.length),
        'Cache-Control': 'private, no-store', // a personal document: never kept by a shared cache
      });
      res.status(200).end(pdf);
    } catch (err) {
      if (err instanceof HttpError) return res.status(err.status).json(err.toJSON());
      next(err);
    }
  });

  return router;
}

// The real service, created on first use so tests never load Prisma.
let service;
function live() {
  if (!service) {
    const db = require('../lib/prisma');
    const { audit, ACTIONS } = require('../lib/audit');
    const { createCertificateService } = require('../certificates/service');
    service = createCertificateService({
      db,
      audit,
      ACTIONS,
      verifyBaseUrl: (process.env.CLIENT_URL || '').replace(/\/+$/, ''),
    });
  }
  return service;
}

module.exports = createCertificateRouter({ getService: live });
module.exports.createCertificateRouter = createCertificateRouter;
