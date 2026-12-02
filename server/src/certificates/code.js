// Certificate verification codes (CERT-01, CERT-03). Zain.
//
// A code looks like  EH-7K3M-Q9XA-4WTD  (12 random characters in 3 groups of 4).
// - Letters/digits that look alike (0 O 1 I) are left out, so it is easy to read and type.
// - 32 possible characters x 12 places = 60 bits, far too many to guess one by one.
// - The code is public (printed on the certificate, shown in the verify link). It is NOT a secret;
//   it only has to be unique and hard to guess.
//
//   generateCode()        -> 'EH-7K3M-Q9XA-4WTD'  (new random code; the caller saves it)
//   normalizeCode(text)   -> canonical code, or null if it can't be one.
//                            Accepts lower case, spaces, hyphens, pasted invisible characters,
//                            and the code with or without the 'EH' start.

const crypto = require('node:crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 characters, no 0 O 1 I
const BODY_LENGTH = 12;
const PREFIX = 'EH';

const format = (body) => `${PREFIX}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;

function generateCode() {
  let body = '';
  for (let i = 0; i < BODY_LENGTH; i++) {
    body += ALPHABET[crypto.randomInt(ALPHABET.length)]; // randomInt has no modulo bias
  }
  return format(body);
}

function normalizeCode(input) {
  if (typeof input !== 'string' || input.length > 100) return null;

  // Keep only letters and digits: drops spaces, hyphens, zero-width and other invisible characters.
  let text = input.toUpperCase().replace(/[^A-Z0-9]/g, '');

  // Someone may type only the 12 characters; strip the EH start when the full 14 are there.
  if (text.length === BODY_LENGTH + PREFIX.length && text.startsWith(PREFIX)) text = text.slice(PREFIX.length);

  if (text.length !== BODY_LENGTH) return null;
  for (const ch of text) if (!ALPHABET.includes(ch)) return null;
  return format(text);
}

module.exports = { ALPHABET, generateCode, normalizeCode };
