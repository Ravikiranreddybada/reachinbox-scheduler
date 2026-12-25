# SupMail — free cold-email outreach app that does not auto-resend after an unclear send

**Project sub-header:** SupMail | Free cold-email outreach app: campaigns, safe sending, one reply inbox
**Repository:** <https://github.com/Ravikiranreddybada/reachinbox-scheduler> (public)
**Project type:** my own project; sole commit author; Nov 2026 – present
**Reviewed source:** `main` at `2e33b66` (2026-12-25). Branches checked: `main`, `feat/supmail`, `audit-docs`. Not merged: 11 code and test commits (plus this file) on `feat/supmail` and 1 on `audit-docs`
**Resume links:** [GitHub](https://github.com/Ravikiranreddybada/reachinbox-scheduler) · [Live demo](https://reachinbox.129-203-68-36.sslip.io/)
**Other links:** [CI run for the reviewed commit](https://github.com/Ravikiranreddybada/reachinbox-scheduler/actions/runs/51785274183)
**Project status:** built; tested in CI on `2e33b66`; a demo is deployed from an older build

**Tech stack line (select for the role):** TypeScript, Node.js, Express, Next.js, PostgreSQL, Prisma, Redis, BullMQ, Elasticsearch, Docker, GitHub Actions, Google Gemini

> To refresh this file, say **"update resume_SupMail"**. The steps are at the end.

## What the project does

SupMail is for people who send outreach email from their own mailboxes. It connects the mailboxes, runs multi-step campaigns at a safe pace and brings the replies into one inbox. An API stores each email in PostgreSQL, a worker sends it at its scheduled time through a Redis queue, and a web dashboard shows live status.

| Part                           | Who uses it            | What it does                                                                | Status                                                         |
| ------------------------------ | ---------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Mailboxes and domains          | Sender                 | SMTP/IMAP or Google/Microsoft sign-in, limits, health, SPF/DKIM/DMARC check | Built; Google and Microsoft sign-in not tried on real accounts |
| Campaigns and leads            | Sender                 | CSV import, multi-step sequences, A/B variants, scheduling, unsubscribe     | Built and tested                                               |
| Send engine                    | All sending            | Pacing, hourly quotas, retries, recovery after a crash                      | Built and tested                                               |
| Shared reply inbox             | Team                   | Replies from connected mailboxes, tags, reminders, scheduled replies        | Built                                                          |
| AI help (Google Gemini)        | Team                   | Drafts and reply answers from stored facts; a person approves               | Built; needs an API key; answer quality not measured           |
| Pipeline and analytics         | Team                   | Deals, funnel, CSV downloads                                                | Built                                                          |
| Workspaces, API, MCP, webhooks | Team, tools, AI agents | Roles, scoped API keys, automation                                          | Built and tested                                               |

## Resume bullet pool — three core topics

### 1. What it is: the product `[full-stack] [product]`

> Built SupMail, a free cold-email outreach app where users connect their mailboxes, run multi-step campaigns at a safe pace and handle replies in one shared inbox, with AI-written answers that wait for a person's approval before anything is sent.

Evidence: `docs/product/features.md` (feature status); `apps/api/src/services/replyDraft.ts` with `replyDraft.int.test.ts` (a draft is queued for approval and nothing is sent). Limit: no user count is known.

### 2. What was hard: not sending twice `[backend] [distributed systems]`

> Prevented automatic repeat emails after crashes and timeouts: a worker claims each email atomically, records a receipt once the mail server accepts it, and never auto-resends when the outcome is unknown, leaving that decision to the user.

Evidence: `docs/adr/0003-at-least-once-delivery-with-receipts.md` (the rule); `processDelivery` in `apps/api/src/workers/emailWorker.ts` (receipt check); `apps/api/src/domain/sendFailure.ts` (which failures retry); `sendOutcome.int.test.ts`. Limit: SMTP cannot give exactly-once delivery, and a manual retry can send a second copy.

### 3. How we know: tests and load `[backend] [quality]`

> Verified it with 408 automated tests in CI, including 25 workers racing for one email on real PostgreSQL with a single winner, and a local load test across 4 worker replicas in which none of 2,000 emails was attempted twice.

Evidence: CI run for `2e33b66` (195 unit, 213 integration tests passed); `apps/api/src/domain/delivery.int.test.ts` (one winner of 25); `apps/api/scripts/loadtest.ts`. Limit: the load test uses a stubbed mail server, and its spacing check fails (see boundaries).

## Optional alternatives and role guidance

| Role          | Use          |
| ------------- | ------------ |
| SDE / backend | 2, A, 3      |
| Full-stack    | 1, 2, C or D |
| Platform      | A, 2, C      |
| AI            | 1, B, 2      |

### A. Limits shared by many workers `[backend] [platform]`

> Enforced send pacing and hourly quotas across worker replicas with atomic Redis Lua scripts that defer overflow instead of dropping it, reaching about 215 emails/s over 20 senders in a local load test with a stubbed mail server.

Evidence: `reserveSendSlot` in `apps/api/src/services/deliveryGate.ts`; `docs/adr/0002-reserve-send-slots.md`; load test runs below. Limit: not production traffic; do not claim exact spacing.

### B. Access for AI agents `[AI] [platform]`

> Opened the app to AI agents through an MCP server with 23 tools, where each call runs through the same API and permission checks as a user request and a scoped API key can never do more than the role of the person who made it.

Evidence: `apps/api/src/routes/mcp.ts`; `apps/api/src/domain/actions.ts` (23 tools); `apps/api/src/services/developers.int.test.ts` (scope and role limits). Limit: no outside agent use is measured.

### C. Search that survives an outage `[backend] [data]`

> Kept search in step with the database through a transactional outbox and versioned writes, so a Redis outage delays Elasticsearch indexing instead of silently losing scheduled emails, and a late update cannot overwrite a newer status.

Evidence: `docs/adr/0007-search-outbox.md`; `apps/api/src/services/search.ts`; README design table (versioned index). Limit: the deployed demo's search setup was checked only by its health endpoint.

### D. Workspace isolation `[backend] [security]`

> Isolated each workspace's data by filtering every query to its owner, and tested that a signed-in stranger who sends another workspace's real record ids, in a URL or a request body, cannot read or change anything.

Evidence: `apps/api/src/routes/isolation.int.test.ts` ("on every route" and "real ids in a body" cases). Limit: tests, not an outside security review.

## How the bullets are written

Order: what it is, what was hard, how we know. Each bullet is one idea, result or problem first, then how, then proof, 180–300 characters. Pages opened on 2026-12-25:

| Rule                                                                                  | Page                                                                                                                                           |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Accomplishments over duties, measurable data, plain language                          | [Amazon resume tips](https://www.aboutamazon.com/news/workplace/amazon-job-application-resume-writing-tips)                                    |
| Tell the story with data; use the job description's words, truthfully; keep it simple | [Amazon recruiters](https://www.aboutamazon.com/news/workplace/applying-at-amazon-7-tips-from-recruiters)                                      |
| Project name, overall idea, your role and dates, then 2–3 bullets on impact           | [Microsoft educator blog](https://techcommunity.microsoft.com/blog/educatordeveloperblog/how-to-create-an-outstanding-resume---part-2/3753829) |
| "Accomplished X as measured by Y by doing Z"; active verb                             | [Google resume guide](https://services.google.com/fh/files/misc/resume-writing-tips-for-veterans-2021.pdf)                                     |
| Show how you made the impact; clean layout                                            | [Microsoft Life](https://news.microsoft.com/life/make-resume-shine/) (2017)                                                                    |

The [Microsoft careers FAQ](https://careers.microsoft.com/v2/global/en/transparency.html) and [internships page](https://careers.microsoft.com/v2/global/en/universityinternship) were opened too, but their answers did not load, so no rule comes from them. These companies publish tips, not how they shortlist.

**Project block, in the Microsoft order:**

**SupMail** — free cold-email outreach app · Sole developer · Nov 2026 – Current, then bullets 1, 2 and 3.

## Evidence map

| Claim or feature         | Evidence                               | What was verified              | Limit                           |
| ------------------------ | -------------------------------------- | ------------------------------ | ------------------------------- |
| No automatic resend      | ADR 0003, `emailWorker.ts`, tests      | Code on `main`; CI passed      | Not exactly-once                |
| One winner per email     | `delivery.int.test.ts`                 | CI passed                      | 25 claimers in one test process |
| Shared quotas and pacing | `deliveryGate.ts`, tests               | CI passed                      | Load test spacing check fails   |
| AI drafts need approval  | `replyDraft.ts`, tests                 | CI passed, no live Gemini call | Quality not measured            |
| MCP tools and key scopes | `actions.ts`, `developers.int.test.ts` | 23 tools counted; CI passed    | No outside agent use measured   |
| Workspace isolation      | `isolation.int.test.ts`                | CI passed                      | No outside audit                |

## Metrics and measurement conditions

| Metric                 | Value                           | Method and sample                                                           | Environment/date                         | Evidence               |
| ---------------------- | ------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------- | ---------------------- |
| Automated tests        | 408 (195 unit, 213 integration) | Last green CI run                                                           | GitHub Actions, `2e33b66`, 2026-12-25    | CI log                 |
| Emails attempted twice | 0 of 2,000 in each of 4 runs    | 20 senders, 4 worker replicas × 16 jobs, 50 ms spacing, stubbed mail server | Local, 32 threads, `3bcb89e`, 2026-12-25 | `loadtest.ts`          |
| Throughput             | 212–224 emails/s                | Same 4 runs                                                                 | Same                                     | Same                   |
| MCP tools              | 23                              | Counted in code                                                             | `main`, 2026-12-25                       | `actions.ts`           |
| Racing workers         | 25, one winner                  | Integration test                                                            | CI                                       | `delivery.int.test.ts` |

## Link and deployment checks

- GitHub: public (GitHub API, 2026-12-25).
- Live demo: home page HTTP 200 and `/backend/health` reports database, Redis and search as ok (2026-12-25). It uses test inboxes; sign-in and sending were not tried.
- Other endpoints: `/backend/health/live` HTTP 200 (2026-12-25).
- Deployment evidence: version not established. `2e33b66` adds a version field to `/health` and the live response has none, so the demo runs an older build.

## Key ATS keywords supported

TypeScript · Node.js · Express · Next.js · React · PostgreSQL · Prisma · Redis · Lua · BullMQ · Elasticsearch · Distributed systems · Idempotency · Rate limiting · Message queues · REST API · Server-Sent Events · OAuth · RBAC · Docker · CI/CD · MCP · LLM integration

## Accuracy and wording boundaries

- Say "no automatic resend after the server may have accepted it", never "exactly-once".
- Do not claim exact per-sender spacing. The load test failed that check in 4 of 4 runs: smallest gap 39–43 ms against a 50 ms setting.
- No users, customers, revenue or real sending volume are verified.
- Throughput is a local test with a stubbed mail server.
- The README's test count and throughput figure are old; use the numbers here.
- **Not on `main`. Do not use yet:** the 11 code and test commits on `feat/supmail` (ending `368c40e`: fixes to web pages, lead import, email timeline, campaign close-out, single-service workers and password reset, plus lint and a browser test) and the audit notes on `audit-docs`.

## Parked details

Only emails due within 6 hours are held in Redis (ADR 0005); hourly caps are sliding windows; signed webhooks with replay; Prometheus metrics; web push; installable web app.

## Update steps

When the owner says **"update resume_SupMail"**:

1. Stay read only apart from this file, its backup and its copy. No `sudo`, no secrets, no `.env` contents, no deploys. Do not pull, change branch, stash or reset; `git fetch` is allowed. Commit only when asked, and do not push.
2. Copy this file to `~/resume-facts/resume_SupMail.<date>.bak.md`.
3. Read the commit in "Reviewed source", fetch, then check every branch and uncommitted work for changes.
4. Read the product documents first. Take facts from `main` only.
5. Count again from the code. Take test numbers from the last green CI run. Do not run load tests without asking.
6. Check each public link again.
7. Before changing a bullet, open the pages in "How the bullets are written" again and look for newer Amazon and Microsoft guidance.
8. Change only what is different. Replace a bullet if a new result is stronger; keep three core topics.
9. Count each bullet's length with a script (180–300), and check each number has a row in the metrics table.
10. Update the commit and dates, copy the file to `~/resume-facts/`, and tell the owner what changed and what needs a decision.
