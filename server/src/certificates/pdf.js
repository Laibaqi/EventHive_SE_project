// Builds the certificate PDF (CERT-02). Zain.
//
//   const pdf = await buildCertificatePdf({
//     name: 'Sara Khan', eventTitle: 'Tech Talk', eventStartAt: event.startAt,
//     venueName: 'IBA Main Campus', cityName: 'Karachi',
//     code: 'EH-7K3M-Q9XA-4WTD', verifyUrl: 'https://.../verify/EH-7K3M-Q9XA-4WTD',
//   });                                  // -> Buffer, send with Content-Type: application/pdf
//
// No database here: pass in the facts, get the file. The date is shown in Pakistan time (PKT).
//
// Limitation: the built-in PDF fonts only cover Western (Latin-1) letters. Characters outside that
// (e.g. Urdu script, emoji) are shown as "?" instead of breaking the file. The interface is
// English-only (NFR-22). To support other scripts later, embed a font that has them.

const PDFDocument = require('pdfkit');
const { TZ } = require('../lib/time');

const INK = '#1f2937';
const MUTED = '#6b7280';
const ACCENT = '#c2410c';

const latin1Safe = (text) =>
  String(text ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\u0020-\u007E\u00A0-\u00FF]/g, '?')
    .trim();

function formatEventDate(date) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, dateStyle: 'long' }).format(new Date(date));
}

// Largest font size (from maxSize down to minSize) at which the text fits on one line.
function fitFontSize(doc, text, font, maxSize, minSize, maxWidth) {
  let size = maxSize;
  doc.font(font);
  while (size > minSize) {
    doc.fontSize(size);
    if (doc.widthOfString(text) <= maxWidth) break;
    size -= 1;
  }
  return size;
}

function buildCertificatePdf({ name, eventTitle, eventStartAt, venueName, cityName, code, verifyUrl, compress = true }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 50,
      compress, // only turned off in tests, so the text can be read back
      info: { Title: 'EventHive certificate of attendance', Author: 'EventHive' },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      const { width, height } = doc.page;
      const left = 70;
      const contentWidth = width - left * 2;
      const center = { width: contentWidth, align: 'center' };

      // Border
      doc.lineWidth(3).strokeColor(ACCENT).rect(30, 30, width - 60, height - 60).stroke();
      doc.lineWidth(0.75).strokeColor(ACCENT).rect(38, 38, width - 76, height - 76).stroke();

      // Heading
      doc.font('Helvetica-Bold').fontSize(14).fillColor(ACCENT).text('EVENTHIVE', left, 70, center);
      doc.font('Helvetica-Bold').fontSize(34).fillColor(INK).text('Certificate of Attendance', left, 95, center);

      doc.font('Helvetica').fontSize(14).fillColor(MUTED).text('This certifies that', left, 160, center);

      // Attendee name: one line, shrinks for long names
      const safeName = latin1Safe(name);
      const nameSize = fitFontSize(doc, safeName, 'Helvetica-Bold', 40, 18, contentWidth);
      doc.font('Helvetica-Bold').fontSize(nameSize).fillColor(INK).text(safeName, left, 190, center);

      doc.font('Helvetica').fontSize(14).fillColor(MUTED).text('attended', left, 250, center);

      // Event title: may wrap onto two lines
      doc.font('Helvetica-Bold').fontSize(24).fillColor(INK).text(latin1Safe(eventTitle), left, 278, center);

      // Date and venue (below the title, wherever it ended)
      const place = [latin1Safe(venueName), latin1Safe(cityName)].filter(Boolean).join(', ');
      const details = [formatEventDate(eventStartAt), place].filter(Boolean).join('  |  ');
      doc.font('Helvetica').fontSize(14).fillColor(MUTED).text(details, left, doc.y + 14, center);

      // Verification code
      doc.font('Helvetica').fontSize(11).fillColor(MUTED).text('Verification code', left, height - 140, center);
      doc.font('Courier-Bold').fontSize(20).fillColor(INK).text(latin1Safe(code), left, height - 122, center);
      if (verifyUrl) {
        doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(`Verify this certificate at ${latin1Safe(verifyUrl)}`, left, height - 92, center);
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { buildCertificatePdf, formatEventDate, latin1Safe };
