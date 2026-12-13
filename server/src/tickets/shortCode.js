// Short ticket codes (Sprint 3). A code looks like  K7M3QX : 6 letters and digits.
//
// - Printed under the ticket's QR code, so the organizer can type it if the camera fails.
// - Same alphabet as certificate codes: no look-alikes (0 O 1 I), so it is easy to read out.
// - 32 x 32 x 32 x 32 x 32 x 32 = about 1 billion codes; the database keeps each one unique.
// - The QR code itself still holds the long signed token (lib/qr.js), so QR codes that
//   were already sent keep working and still can't be faked.
// - A typed code is only accepted by the organizer of that ticket's own event, and only once.
//
//   generateShortCode()      -> 'K7M3QX'
//   normalizeShortCode(text) -> 'K7M3QX', or null if the text can't be a short code
//                               (accepts lower case, spaces and hyphens: "k7m-3qx").

const crypto = require('node:crypto');
const { ALPHABET } = require('../certificates/code');

const SHORT_CODE_LENGTH = 6;

function generateShortCode() {
  let code = '';
  for (let i = 0; i < SHORT_CODE_LENGTH; i++) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return code;
}

function normalizeShortCode(input) {
  if (typeof input !== 'string' || input.length > 40) return null;
  const text = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (text.length !== SHORT_CODE_LENGTH) return null;
  for (const ch of text) if (!ALPHABET.includes(ch)) return null;
  return text;
}

// A code no other ticket has yet. `ticketTable` is db.ticket or tx.ticket.
// Clashes are about 1 in a million even with thousands of tickets, so this almost never loops.
async function uniqueShortCode(ticketTable, tries = 5) {
  for (let i = 0; i < tries; i++) {
    const code = generateShortCode();
    const taken = await ticketTable.findFirst({ where: { shortCode: code }, select: { id: true } });
    if (!taken) return code;
  }
  throw new Error('Could not pick a free ticket code, please try again');
}

module.exports = { SHORT_CODE_LENGTH, generateShortCode, normalizeShortCode, uniqueShortCode };
