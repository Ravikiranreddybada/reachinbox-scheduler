# SupMail project rules

## What this is

- **SupMail** (capital S, capital M) is the user's own cold-email outreach app. It is a personal product. The folder and repo keep the old ReachInbox name (ADR 0008).
- Feature status: `docs/product/features.md`. What is left: `docs/product/roadmap.md`. Brand and logo: `docs/product/brand.md`.
- SupMail work happens on branch `feat/supmail`, never directly on `main`.
- Only two branches: `feat/supmail` (work) and `main` (deploy). When work is tested, fast-forward `main` to `feat/supmail` and push. Oracle deploys build from `main`. One worktree only: `/home/ravi/ReachInbox`.
- Completely free for all customers: no plans, credits, billing or paywalls.
- No invented metrics, and no setting that does nothing.
- Use our own logo, name, copy and art. Do not copy another product's.

## Resume file

- `docs/resume_SupMail.md` holds the resume facts and bullets for this project.
- When the owner says "update resume_SupMail", follow "Update steps" in docs/resume_SupMail.md.

## Engineering rules

- No cron. Schedule with BullMQ delayed jobs.
- One send path: an `Email` row through `processDelivery`. Never send the same email twice.
- Future emails survive restarts. PostgreSQL is the source of truth.
- Limits and secrets come from env. No hardcoded values.
- Never run the worker on the real dev database for a test. Use the demo database.

## Git and deploy

- Hosting is Oracle. Do not deploy to Render or Vercel.
- Deploy only when the user says "deploy".
- Deploys are manual. The steps are in `docs/reference/oracle-deploy.md` (local only). Never commit server or SSH details: this repo is public.
- The server has 1 GB RAM. Keep memory use low, build the web app off the server, and do not run Elasticsearch there.
- You can push to origin and `main` at any time. A push must not start a deployment, so `vercel.json` (root and `apps/web`) turns Vercel Git deployments off.

## Browser testing

- Never ask permission to use the Chrome browser (or Playwright) on localhost for this project. Just use it.
- This overrides the global rule that says to ask first.
- Still never type real passwords or 2FA codes. The user does Google login.
