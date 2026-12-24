# ReachInbox project rules

## What this is

- The user's own cold-email outreach app. It is a personal product.
- Completely free for all customers: no plans, credits, billing or paywalls.
- No invented metrics, and no setting that does nothing.
- Use our own logo, name, copy and art. Do not copy another product's.

## Engineering rules

- No cron. Schedule with BullMQ delayed jobs.
- One send path: an `Email` row through `processDelivery`. Never send the same email twice.
- Future emails survive restarts. PostgreSQL is the source of truth.
- Limits and secrets come from env. No hardcoded values.
- Never run the worker on the real dev database for a test. Use the demo database.

## Browser testing

- Never ask permission to use the Chrome browser (or Playwright) on localhost for this project. Just use it.
- This overrides the global rule that says to ask first.
- Still never type real passwords or 2FA codes. The user does Google login.
