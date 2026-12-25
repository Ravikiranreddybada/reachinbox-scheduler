-- An email that only reached the test server must say so, also after its mailbox is connected.
ALTER TABLE "Email" ADD COLUMN "testDelivery" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Email" ADD COLUMN "previewUrl" TEXT;

-- Until now, a mailbox without a login sent through the shared test server.
UPDATE "Email" SET "testDelivery" = true
FROM "Sender"
WHERE "Email"."senderId" = "Sender"."id" AND "Email"."status" = 'SENT' AND "Sender"."smtpUser" IS NULL;
