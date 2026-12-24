-- S5: an out-of-office reply holds the lead until its return date.
ALTER TABLE "CampaignLead" ADD COLUMN "resumeAt" TIMESTAMP(3);
