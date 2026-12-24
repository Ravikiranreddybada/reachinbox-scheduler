-- Why a lead stopped or was skipped.
ALTER TABLE "CampaignLead" ADD COLUMN "stopReason" TEXT;

-- The timeline of one email.
CREATE TABLE "EmailEvent" (
    "id" TEXT NOT NULL,
    "emailId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "EmailStatus",
    "fromStatus" "EmailStatus",
    "message" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    "count" INTEGER NOT NULL DEFAULT 1,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EmailEvent_emailId_at_idx" ON "EmailEvent"("emailId", "at");

ALTER TABLE "EmailEvent" ADD CONSTRAINT "EmailEvent_emailId_fkey"
    FOREIGN KEY ("emailId") REFERENCES "Email"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One status event for every insert and every status change, whatever code
-- path made it (createMany, updateMany, raw SQL). clock_timestamp() keeps
-- several changes inside one transaction in order.
CREATE FUNCTION "email_status_event"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW."status" IS DISTINCT FROM OLD."status" THEN
    INSERT INTO "EmailEvent" ("id", "emailId", "kind", "status", "fromStatus", "message", "details", "at", "lastAt")
    VALUES (
      gen_random_uuid()::text,
      NEW."id",
      'status',
      NEW."status",
      CASE WHEN TG_OP = 'UPDATE' THEN OLD."status" END,
      NEW."errorMessage",
      jsonb_build_object('scheduledAt', to_char(NEW."scheduledAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'attempts', NEW."attempts"),
      clock_timestamp(),
      clock_timestamp()
    );
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "email_status_event"
    AFTER INSERT OR UPDATE OF "status" ON "Email"
    FOR EACH ROW EXECUTE FUNCTION "email_status_event"();
