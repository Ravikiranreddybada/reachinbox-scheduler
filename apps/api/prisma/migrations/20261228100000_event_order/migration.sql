-- A timeline is ordered by the database's own counter. "at" came from two clocks
-- (the trigger's and the app's), so events could appear in the wrong order.
ALTER TABLE "EmailEvent" ADD COLUMN "seq" INTEGER;

UPDATE "EmailEvent" AS event SET "seq" = ordered.seq
FROM (SELECT "id", row_number() OVER (ORDER BY "at", "id") AS seq FROM "EmailEvent") AS ordered
WHERE event."id" = ordered."id";

CREATE SEQUENCE "EmailEvent_seq_seq" AS INTEGER OWNED BY "EmailEvent"."seq";
SELECT setval('"EmailEvent_seq_seq"', COALESCE(MAX("seq"), 0) + 1, false) FROM "EmailEvent";
ALTER TABLE "EmailEvent"
    ALTER COLUMN "seq" SET DEFAULT nextval('"EmailEvent_seq_seq"'),
    ALTER COLUMN "seq" SET NOT NULL;

DROP INDEX "EmailEvent_emailId_at_idx";
CREATE INDEX "EmailEvent_emailId_seq_idx" ON "EmailEvent"("emailId", "seq");
