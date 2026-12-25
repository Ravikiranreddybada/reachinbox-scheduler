# ADR 0003 — SMTP delivery: retry only what was clearly not sent

Status: accepted

## Context

SMTP offers no idempotency key, so exactly-once delivery to a third party cannot be guaranteed. We can control every duplicate that our own system causes.

## Decision

The promise: **at most one automatic attempt after the server may have accepted an email. Unknown results are shown to the user.**

1. Claim each email with a compare-and-set `UPDATE`, so only one worker sends it.
2. Write a Redis receipt immediately after SMTP accepts, before updating PostgreSQL. A retry that finds the receipt only records `SENT`.
3. Retry on its own only when the server clearly did not take the message: DNS error, refused connection, login or TLS error, connection or greeting timeout, or a 4xx reply. A 5xx reply fails at once.
4. Every other failure, such as a timeout or a closed connection after the hand-over, is **unknown**. The email becomes `FAILED`, keeps its quota charge, and only the user can send it again.
5. Nodemailer's pool does not re-queue messages (`maxRequeues: 0`): it would resend them without asking us.
6. Send a stable `Message-ID` derived from the email ID.
7. Count prevented duplicates as a metric.

## Consequences

- A worker that dies during a send leaves an unknown result: the email is marked `FAILED`, not resent.
- Some emails that did not arrive show as failed and need a click on Retry. We choose this over sending twice.
- A user who presses Retry on an unknown result can cause a second copy. The screen says to check first.
- Database outages after a send cannot cause a second email (integration test: receipt path).

The file name still says "at-least-once"; it is kept so links do not break.
