-- CreateEnum
CREATE TYPE "CommandStatus" AS ENUM ('DRAFT', 'RUNNING', 'DONE', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "CommandPlan" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "request" TEXT NOT NULL,
    "planner" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "results" JSONB NOT NULL DEFAULT '[]',
    "status" "CommandStatus" NOT NULL DEFAULT 'DRAFT',
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "CommandPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CommandPlan_workspaceId_createdAt_idx" ON "CommandPlan"("workspaceId", "createdAt");

-- AddForeignKey
ALTER TABLE "CommandPlan" ADD CONSTRAINT "CommandPlan_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommandPlan" ADD CONSTRAINT "CommandPlan_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
