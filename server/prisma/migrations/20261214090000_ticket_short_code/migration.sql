-- Short ticket codes (Sprint 3): 6 letters/digits, shown under the QR code and typed at check-in.
-- The QR token (qrToken) is NOT changed, so tickets already sent keep working.

ALTER TABLE "Ticket" ADD COLUMN "shortCode" VARCHAR(6);

-- Give every existing ticket a code. Same alphabet as the app (no 0 O 1 I).
-- A clash is retried, so the unique index below can always be created.
DO $$
DECLARE
  alphabet CONSTANT TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  t RECORD;
  candidate TEXT;
BEGIN
  FOR t IN SELECT "id" FROM "Ticket" WHERE "shortCode" IS NULL ORDER BY "id" LOOP
    LOOP
      candidate := '';
      FOR i IN 1..6 LOOP
        candidate := candidate || substr(alphabet, 1 + floor(random() * 32)::int, 1);
      END LOOP;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "Ticket" WHERE "shortCode" = candidate);
    END LOOP;
    UPDATE "Ticket" SET "shortCode" = candidate WHERE "id" = t."id";
  END LOOP;
END $$;

CREATE UNIQUE INDEX "Ticket_shortCode_key" ON "Ticket"("shortCode");
