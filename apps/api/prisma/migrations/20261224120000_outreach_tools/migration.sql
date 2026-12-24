-- AlterEnum
ALTER TYPE "CampaignKind" ADD VALUE 'SYSTEM';

-- CreateEnum
CREATE TYPE "StepCondition" AS ENUM ('ALWAYS', 'OPENED', 'NOT_OPENED', 'CLICKED', 'NOT_CLICKED');
CREATE TYPE "EmailCheck" AS ENUM ('OK', 'RISKY', 'INVALID');

-- AlterTable
ALTER TABLE "SequenceStep" ADD COLUMN "condition" "StepCondition" NOT NULL DEFAULT 'ALWAYS';
ALTER TABLE "StepVariant" ADD COLUMN "attachmentIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Lead" ADD COLUMN "emailCheck" "EmailCheck",
ADD COLUMN "emailCheckNote" TEXT NOT NULL DEFAULT '',
ADD COLUMN "emailCheckedAt" TIMESTAMP(3);
ALTER TABLE "Sender" ADD COLUMN "oauthProvider" TEXT,
ADD COLUMN "oauthRefreshToken" TEXT,
ADD COLUMN "trackingDomain" TEXT,
ADD COLUMN "rampStartedAt" TIMESTAMP(3),
ADD COLUMN "rampStart" INTEGER,
ADD COLUMN "rampStep" INTEGER;

-- CreateTable
CREATE TABLE "ScheduleTemplate" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "schedule" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ScheduleTemplate_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ApiKey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "MailDomain" (
    "domain" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "hasMx" BOOLEAN NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MailDomain_pkey" PRIMARY KEY ("domain")
);

-- The owner of account mail, such as a password reset. It has no login, and the
-- reserved ".invalid" address cannot belong to a person.
INSERT INTO "User" ("id", "email", "name") VALUES ('system', 'system@reachinbox.invalid', 'System')
ON CONFLICT DO NOTHING;

-- CreateIndex
CREATE INDEX "ScheduleTemplate_userId_createdAt_idx" ON "ScheduleTemplate"("userId", "createdAt");
CREATE UNIQUE INDEX "ApiKey_hash_key" ON "ApiKey"("hash");
CREATE INDEX "ApiKey_userId_idx" ON "ApiKey"("userId");

-- AddForeignKey
ALTER TABLE "ScheduleTemplate" ADD CONSTRAINT "ScheduleTemplate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
