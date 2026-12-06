// Rate limit for the PUBLIC verify endpoint (CERT-03): anyone can call it without logging in, so it
// needs a limit, but a different one from login: people check certificates one at a time.
// 60 requests per 15 minutes per IP. Over the limit: 429 in the team format.
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { clientIp } = require('../middleware/clientKey');

function createVerifyLimiter({ limit = 60, windowMs = 15 * 60 * 1000 } = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => ipKeyGenerator(clientIp(req)), // real visitor address on Railway
    handler: (req, res) => res.status(429).json({ error: 'Too many tries. Please wait and try again.', field: null }),
  });
}

module.exports = { createVerifyLimiter, verifyLimiter: createVerifyLimiter() };
