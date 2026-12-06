-- Laiba (Sprint 2): organizers can cancel a published event.
-- New status value, plus when it was cancelled and the organizer's reason (shown to attendees).
ALTER TYPE "EventStatus" ADD VALUE 'CANCELLED';

ALTER TABLE "Event" ADD COLUMN "cancelledAt" TIMESTAMPTZ(3),
ADD COLUMN "cancelReason" TEXT;
