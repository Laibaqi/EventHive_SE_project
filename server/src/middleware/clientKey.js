// Who is making this request, for the rate limiters (AUTH-02, AUTH-06, CERT-03, NFR-12).
//
// Railway's edge sends each request through more than one proxy, so Express's req.ip (with
// trust proxy 1) can be a proxy address that changes from request to request. Then the
// counters split and the limits hit late or never (found in testing: TC-SRV-02, TC-PW-32,
// TC-CERT-29). Railway's edge always overwrites the X-Real-IP header with the real visitor's
// address (callers can't fake it through the public domain), and Railway recommends reading
// it for rate limiting. Locally there is no edge, so we fall back to req.ip.

function clientIp(req) {
  const real = req.headers && req.headers['x-real-ip'];
  const ip = typeof real === 'string' ? real.split(',')[0].trim() : '';
  return ip || req.ip || '';
}

// The "account" part of the per-account limit: the email in the body (login, forgot, reset,
// verify and resend code), or the logged-in user when there is no email (change password).
function accountOf(req) {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (email) return email;
  if (req.user && req.user.id != null) return `user:${req.user.id}`;
  return '';
}

module.exports = { clientIp, accountOf };
