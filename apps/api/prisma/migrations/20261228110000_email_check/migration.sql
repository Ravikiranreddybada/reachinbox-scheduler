-- Only accounts made from now on can wait for an address check: nobody is locked out.
ALTER TABLE "User" ADD COLUMN "awaitingEmailCheck" BOOLEAN NOT NULL DEFAULT false;
