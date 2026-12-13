// Hamza: a ticket's QR code and its "Download ticket" button (CHCK-02).
// The QR holds the signed token from the server (TCKT-02): EH1.<ticketId>.<eventId>.<signature>.
// Below it is the short ticket code (e.g. K7M3QX) to type by hand if the camera fails.
import { useRef } from 'react';
import { QRCodeCanvas } from 'qrcode.react';

export default function TicketQr({ ticket }) {
  const canvasRef = useRef(null);

  // The QR is drawn on a <canvas>, which the browser can turn into a PNG file.
  function download() {
    const link = document.createElement('a');
    link.href = canvasRef.current.toDataURL('image/png');
    link.download = `eventhive-ticket-${ticket.id}.png`;
    link.click();
  }

  return (
    <div className="tickets-qr">
      {/* 240px with a white border (marginSize) so phone cameras can read it, also from the saved PNG. */}
      <QRCodeCanvas
        ref={canvasRef}
        value={ticket.qrToken}
        size={240}
        marginSize={4}
        level="M"
        className="tickets-qr-code"
        aria-label="Ticket QR code"
      />
      <p className="tickets-qr-hint">Show this QR code at the entrance to check in.</p>
      {/* The scanner also lets the organizer type the code if the camera fails.
          Tickets made before short codes existed fall back to the long QR text. */}
      {ticket.shortCode ? (
        <>
          <p className="tickets-code">
            Ticket code: <code>{ticket.shortCode}</code>
          </p>
          <p className="tickets-qr-hint">
            If the QR code can't be scanned, read this 6-character code to the organizer. It works once, only
            for this event.
          </p>
        </>
      ) : (
        <p className="tickets-code">
          Code: <code>{ticket.qrToken}</code>
        </p>
      )}
      <button type="button" className="tickets-button-secondary" onClick={download}>
        Download ticket
      </button>
    </div>
  );
}
