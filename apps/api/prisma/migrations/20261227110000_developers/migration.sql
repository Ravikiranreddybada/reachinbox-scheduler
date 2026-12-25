-- CreateEnum
CREATE TYPE "ApiKeyScope" AS ENUM ('READ', 'WRITE', 'SEND');

-- CreateEnum
CREATE TYPE "HubspotSyncStatus" AS ENUM ('PENDING', 'DONE', 'FAILED');

-- AlterTable
ALTER TABLE "ApiKey" ADD COLUMN     "scope" "ApiKeyScope" NOT NULL DEFAULT 'READ';

-- AlterTable
ALTER TABLE "WebhookDelivery" ADD COLUMN     "replayOfId" TEXT;

-- CreateTable
CREATE TABLE "HubspotConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "portalId" INTEGER,
    "syncInterested" BOOLEAN NOT NULL DEFAULT true,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HubspotConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HubspotSync" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "status" "HubspotSyncStatus" NOT NULL DEFAULT 'PENDING',
    "contactId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HubspotSync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HubspotConnection_userId_key" ON "HubspotConnection"("userId");

-- CreateIndex
CREATE INDEX "HubspotSync_status_idx" ON "HubspotSync"("status");

-- CreateIndex
CREATE UNIQUE INDEX "HubspotSync_userId_leadId_key" ON "HubspotSync"("userId", "leadId");

-- AddForeignKey
ALTER TABLE "HubspotConnection" ADD CONSTRAINT "HubspotConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HubspotSync" ADD CONSTRAINT "HubspotSync_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HubspotSync" ADD CONSTRAINT "HubspotSync_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keys made before scopes could already send. They keep that right; new keys start read only.
UPDATE "ApiKey" SET "scope" = 'SEND';
