-- S4 mailbox health centre: tags, failure streak and quarantine per mailbox,
-- an incident log per mailbox, and the security gateway of a mail domain.
ALTER TABLE "Sender" ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Sender" ADD COLUMN "failStreak" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Sender" ADD COLUMN "quarantinedAt" TIMESTAMP(3);
ALTER TABLE "Sender" ADD COLUMN "quarantineReason" TEXT;
ALTER TABLE "MailDomain" ADD COLUMN "gateway" TEXT;

CREATE TABLE "SenderIncident" (
    "id" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SenderIncident_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SenderIncident_senderId_createdAt_idx" ON "SenderIncident"("senderId", "createdAt");
ALTER TABLE "SenderIncident" ADD CONSTRAINT "SenderIncident_senderId_fkey"
    FOREIGN KEY ("senderId") REFERENCES "Sender"("id") ON DELETE CASCADE ON UPDATE CASCADE;
