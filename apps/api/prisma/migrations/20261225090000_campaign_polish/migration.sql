-- S3 campaign polish: CC and BCC per sequence step, and a reply-to address per mailbox.
ALTER TABLE "SequenceStep" ADD COLUMN "cc" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "SequenceStep" ADD COLUMN "bcc" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Sender" ADD COLUMN "replyTo" TEXT;
