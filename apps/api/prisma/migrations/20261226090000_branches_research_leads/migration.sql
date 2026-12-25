-- CreateEnum
CREATE TYPE "BranchRule" AS ENUM ('OPENED', 'CLICKED', 'REPLIED');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('PENDING', 'OK', 'FAILED');

-- CreateEnum
CREATE TYPE "AiValueStatus" AS ENUM ('PENDING', 'DRAFT', 'APPROVED', 'REJECTED', 'FAILED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "aiKey" TEXT,
ADD COLUMN     "aiKeySetAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SequenceStep" ADD COLUMN     "branch" TEXT NOT NULL DEFAULT 'A',
ADD COLUMN     "branchOn" "BranchRule";

-- AlterTable
ALTER TABLE "CampaignLead" ADD COLUMN     "branch" TEXT NOT NULL DEFAULT 'A';

-- CreateTable
CREATE TABLE "LeadResearch" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "summary" TEXT NOT NULL DEFAULT '',
    "method" TEXT NOT NULL DEFAULT 'page',
    "status" "TaskStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadResearch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiColumn" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "useResearch" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiColumn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadAiValue" (
    "id" TEXT NOT NULL,
    "columnId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "value" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT '',
    "status" "AiValueStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadAiValue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadSheet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "listId" TEXT,
    "url" TEXT NOT NULL,
    "sheetId" TEXT NOT NULL,
    "gid" TEXT NOT NULL DEFAULT '0',
    "refreshHours" INTEGER,
    "nextRefreshAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT NOT NULL DEFAULT '',
    "lastAdded" INTEGER NOT NULL DEFAULT 0,
    "lastUpdated" INTEGER NOT NULL DEFAULT 0,
    "lastSkipped" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadSheet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadExport" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "actorId" TEXT,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "rows" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LeadResearch_leadId_key" ON "LeadResearch"("leadId");

-- CreateIndex
CREATE UNIQUE INDEX "AiColumn_userId_name_key" ON "AiColumn"("userId", "name");

-- CreateIndex
CREATE INDEX "LeadAiValue_columnId_status_idx" ON "LeadAiValue"("columnId", "status");

-- CreateIndex
CREATE INDEX "LeadAiValue_leadId_idx" ON "LeadAiValue"("leadId");

-- CreateIndex
CREATE UNIQUE INDEX "LeadAiValue_columnId_leadId_key" ON "LeadAiValue"("columnId", "leadId");

-- CreateIndex
CREATE INDEX "LeadSheet_userId_idx" ON "LeadSheet"("userId");

-- CreateIndex
CREATE INDEX "LeadExport_userId_createdAt_idx" ON "LeadExport"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "LeadResearch" ADD CONSTRAINT "LeadResearch_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiColumn" ADD CONSTRAINT "AiColumn_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAiValue" ADD CONSTRAINT "LeadAiValue_columnId_fkey" FOREIGN KEY ("columnId") REFERENCES "AiColumn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAiValue" ADD CONSTRAINT "LeadAiValue_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSheet" ADD CONSTRAINT "LeadSheet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSheet" ADD CONSTRAINT "LeadSheet_listId_fkey" FOREIGN KEY ("listId") REFERENCES "LeadList"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadExport" ADD CONSTRAINT "LeadExport_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

