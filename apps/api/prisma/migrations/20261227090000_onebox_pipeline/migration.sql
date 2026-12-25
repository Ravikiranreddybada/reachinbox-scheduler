-- CreateEnum
CREATE TYPE "KnowledgeKind" AS ENUM ('PAGE', 'FAQ');

-- CreateEnum
CREATE TYPE "ReplyDraftStatus" AS ENUM ('PENDING', 'HANDOFF', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "DealStatus" AS ENUM ('OPEN', 'WON', 'LOST');

-- AlterTable
ALTER TABLE "Thread" ADD COLUMN     "leadId" TEXT;

-- CreateTable
CREATE TABLE "KnowledgeEntry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "KnowledgeKind" NOT NULL DEFAULT 'PAGE',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReplyDraft" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "sources" JSONB NOT NULL DEFAULT '[]',
    "handoffReason" TEXT NOT NULL DEFAULT '',
    "status" "ReplyDraftStatus" NOT NULL DEFAULT 'PENDING',
    "answersMessageId" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "emailId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReplyDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Deal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "leadId" TEXT,
    "threadId" TEXT,
    "name" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,
    "ownerId" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "status" "DealStatus" NOT NULL DEFAULT 'OPEN',
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Deal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KnowledgeEntry_userId_updatedAt_idx" ON "KnowledgeEntry"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "ReplyDraft_userId_status_createdAt_idx" ON "ReplyDraft"("userId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ReplyDraft_threadId_idx" ON "ReplyDraft"("threadId");

-- CreateIndex
CREATE UNIQUE INDEX "Deal_threadId_key" ON "Deal"("threadId");

-- CreateIndex
CREATE INDEX "Deal_userId_status_idx" ON "Deal"("userId", "status");

-- CreateIndex
CREATE INDEX "Deal_leadId_idx" ON "Deal"("leadId");

-- CreateIndex
CREATE INDEX "Thread_leadId_idx" ON "Thread"("leadId");

-- AddForeignKey
ALTER TABLE "Thread" ADD CONSTRAINT "Thread_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeEntry" ADD CONSTRAINT "KnowledgeEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplyDraft" ADD CONSTRAINT "ReplyDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplyDraft" ADD CONSTRAINT "ReplyDraft_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "Thread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deal" ADD CONSTRAINT "Deal_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "Thread"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Full-text search over the knowledge base ('english' so "prices" finds "pricing").
CREATE INDEX "KnowledgeEntry_search_idx" ON "KnowledgeEntry"
  USING GIN (to_tsvector('english', "title" || ' ' || "body"));

-- Link existing conversations to their lead: by campaign first, then by the contact's address.
UPDATE "Thread" t SET "leadId" = cl."leadId"
  FROM "CampaignLead" cl WHERE t."campaignLeadId" = cl."id" AND t."leadId" IS NULL;
UPDATE "Thread" t SET "leadId" = l."id"
  FROM "Lead" l WHERE t."leadId" IS NULL AND l."userId" = t."userId" AND l."email" = t."contactEmail";
