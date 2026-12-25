# SupMail — free cold-email outreach app with a no-duplicate send engine

**Project sub-header:** SupMail | Free cold-email outreach app: campaigns, safe sending, one reply inbox
**Repository:** <https://github.com/Ravikiranreddybada/reachinbox-scheduler> (public)
**Reviewed source:** local checkout, branch `feat/supmail`, commit `3bcb89e`, with uncommitted work present; reviewed 2026-12-25
**Resume links:** [GitHub](https://github.com/Ravikiranreddybada/reachinbox-scheduler) · [Live Demo](https://reachinbox.129-203-68-36.sslip.io/)
**Other links:** none
**Project status:** personal project, first commit 2026-11-09, all commits by one author. Tested locally on 2026-12-25. A demo is online; which commit it runs is not established.

**Tech stack line:** TypeScript, Node.js, Express, Next.js, PostgreSQL, Prisma, Redis, BullMQ, Elasticsearch, Docker, GitHub Actions, Google Gemini

## What the project does

SupMail lets a person connect their mailboxes, run multi-step email campaigns at a safe pace and handle every reply in one inbox. An Express API stores each email in PostgreSQL, BullMQ workers on Redis send it at its scheduled time, and a Next.js dashboard shows live status. The hard part, and the part to talk about in an interview, is sending on time without losing or repeating an email when processes crash.

## Ready to paste

**SupMail** | TypeScript, Next.js, Express, PostgreSQL, Redis, BullMQ | [GitHub] [Live Demo] | Nov 2026 – Present

- Built SupMail, a free cold-email outreach app (Next.js, Express, PostgreSQL) with multi-step campaigns, a shared reply inbox, team roles and AI reply drafts that cite stored facts and wait for human approval, covered by 398 unit and integration tests.
- Engineered a crash-safe send pipeline with BullMQ delayed jobs, atomic row claims, Redis delivery receipts and a reconciler, so an email the mail server may have accepted is never auto-resent; load tests attempted none of 2,000 emails twice.
- Designed send pacing and hourly quotas as atomic Redis Lua scripts (per sender, campaign, tenant and global) that defer overflow instead of dropping it, reaching about 215 emails/s across 20 senders in a local load test with a stubbed mail server.

## Resume bullet pool — three core topics

### 1. What the product is `[full-stack] [product] [AI]`

Built SupMail, a free cold-email outreach app (Next.js, Express, PostgreSQL) with multi-step campaigns, a shared reply inbox, team roles and AI reply drafts that cite stored facts and wait for human approval, covered by 398 unit and integration tests.

**Why this shape:** it goes first so the reader knows what was built before any internals.

Evidence: `docs/product/features.md`; AI quote check in `apps/api/src/services/replyDraft.ts` (lines 117–123); draft waits for approval in `replyDraft.int.test.ts`; test run of 2026-12-25.

### 2. No lost or repeated email `[backend] [distributed systems]`

Engineered a crash-safe send pipeline with BullMQ delayed jobs, atomic row claims, Redis delivery receipts and a reconciler, so an email the mail server may have accepted is never auto-resent; load tests attempted none of 2,000 emails twice.

**Why this shape:** action, then mechanisms, then the guarantee in plain words, then the measured proof. Each mechanism is a likely interview question.

Evidence: `docs/adr/0003-at-least-once-delivery-with-receipts.md`; receipt check in `apps/api/src/workers/emailWorker.ts` (`processDelivery`); `apps/api/src/domain/delivery.int.test.ts` (one winner among 25 claimers); `apps/api/src/services/recovery.ts`; `apps/api/scripts/loadtest.ts`.

### 3. Pacing and quotas across workers `[backend] [platform] [scale]`

Designed send pacing and hourly quotas as atomic Redis Lua scripts (per sender, campaign, tenant and global) that defer overflow instead of dropping it, reaching about 215 emails/s across 20 senders in a local load test with a stubbed mail server.

**Why this shape:** names the design problem (limits shared by many workers), the choice made, and a number with its conditions.

Evidence: `apps/api/src/services/deliveryGate.ts` (`reserveSendSlot`, `acquireSendStart`); `docs/adr/0002-reserve-send-slots.md`; load test figures below.

## Optional alternatives and role guidance

- **AI tooling / platform:** Exposed the app to AI agents through an MCP server with 23 tools and scoped API keys (read, write, send) that never exceed the maker's role; each tool call goes through the same API and permission checks. (`routes/mcp.ts`, `domain/actions.ts`, `services/developers.int.test.ts`)
- **Data / search:** Kept Elasticsearch in step with PostgreSQL through a transactional outbox and versioned writes, so a Redis outage delays indexing without silently missing scheduled emails. (`docs/adr/0007-search-outbox.md`)
- **Security:** Isolated workspaces on every query and tested that a stranger using another workspace's ids can do nothing on any route. (`routes/isolation.int.test.ts`)

| Role       | Use these                     |
| ---------- | ----------------------------- |
| Backend    | 2, 3, then 1                  |
| Full-stack | 1, 2, then search or security |
| AI / ML    | 1, MCP server, then 2         |

## Evidence map

| Claim or feature         | Evidence                           | What was verified                     | Limit                                              |
| ------------------------ | ---------------------------------- | ------------------------------------- | -------------------------------------------------- |
| No automatic resend      | ADR 0003, `emailWorker.ts`, tests  | Integration suite passed              | SMTP cannot give exactly-once delivery             |
| No duplicate attempts    | `loadtest.ts`                      | 0 of 2,000 in each of 4 runs          | Stubbed mail server, one machine, one process      |
| Shared quotas and pacing | `deliveryGate.ts`, ADR 0002, tests | Integration suite passed              | Load test spacing check **failed**, see boundaries |
| AI drafts need approval  | `replyDraft.ts`, its tests         | Tests passed with no live Gemini call | Answer quality was not measured                    |
| Live demo                | URL above                          | Home page returned HTTP 200           | Sign-in and sending were not tried                 |

## Metrics and measurement conditions

| Metric                 | Value                           | Method and sample                                                             | Environment/date                  | Evidence                       |
| ---------------------- | ------------------------------- | ----------------------------------------------------------------------------- | --------------------------------- | ------------------------------ |
| Tests passing          | 398 (190 unit, 208 integration) | `pnpm test`, `pnpm test:integration`                                          | Local, 2026-12-25                 | Test output                    |
| Throughput             | 212–224 emails/s                | 4 runs; 2,000 emails, 20 senders, 4 worker replicas × 16 jobs, 50 ms spacing  | Local, 32 threads, loaded machine | `apps/api/scripts/loadtest.ts` |
| Emails attempted twice | 0 of 2,000 per run              | Same 4 runs                                                                   | Same                              | Same                           |
| Schedule-to-sent p95   | 8.9–9.3 s                       | All 2,000 due at once, so this is mostly queueing behind spacing. Not for use | Same                              | Same                           |

## Link and deployment checks

- GitHub: public, checked through the GitHub API on 2026-12-25. Latest CI run on `main` (`2019268`) succeeded.
- Live demo: HTTP 200 on 2026-12-25. It uses test inboxes, so it does not show real delivery.
- Deployment evidence: none for the reviewed commit. `3bcb89e` was not pushed at review time.

## Key ATS keywords supported

TypeScript · Node.js · Express · Next.js · React · PostgreSQL · Prisma · Redis · Lua · BullMQ · Elasticsearch · Distributed systems · Idempotency · Rate limiting · Message queues · REST API · Server-Sent Events · OAuth · RBAC · Docker · CI/CD · MCP · LLM integration

## Accuracy and wording boundaries

- Do not say "exactly-once". Say "no automatic resend after the server may have accepted it".
- Do not claim exact per-sender spacing under load. All 4 load test runs failed that check: smallest gap 39–43 ms against a 50 ms setting (the test allows 5 ms of slack, the send guard allows 12 ms at this setting).
- No users, customers, revenue or real sending volume are verified. Do not add any.
- Throughput is from a local test with a stubbed mail server. It is not production traffic.
- Google and Microsoft mailbox sign-in were not tested against real accounts.
- The README still says 204 tests and about 250 emails/s. Use the numbers here.

## Parked details

Sliding hourly windows kept as Redis sorted sets; only emails due within 6 hours are held in Redis (ADR 0005); SPF, DKIM and DMARC checks; signed webhooks with replay; Prometheus metrics; web push.

## How the bullets are written

Each bullet is: **strong verb + what was built + how + measured result**, 180–300 characters.

| Rule                                                            | Source                                                                                                                                                                              |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accomplishments over responsibilities; quantify; plain language | [Amazon recruiters](https://www.aboutamazon.com/news/workplace/amazon-job-application-resume-writing-tips)                                                                          |
| Match the words in the job's qualifications                     | Same Amazon page                                                                                                                                                                    |
| Show impact and how you did it; clean, scannable layout         | [Microsoft recruiters](https://news.microsoft.com/life/make-resume-shine/) (2017)                                                                                                   |
| Lead with your strongest project and have a story for it        | [MSDN Magazine](https://learn.microsoft.com/en-us/archive/msdn-magazine/2017/january/upstart-you-re-hired-11-things-to-consider-with-side-projects), a career coach's column        |
| "Accomplished X, measured by Y, by doing Z"                     | [Google's XYZ formula](https://www.inc.com/bill-murphy-jr/google-recruiters-say-these-5-resume-tips-including-x-y-z-formula-will-improve-your-odds-of-getting-hired-at-google.html) |
| One page, standard headings, keywords from the job description  | [Tech Interview Handbook](https://www.techinterviewhandbook.org/resume/)                                                                                                            |

These are public advice pages. The research found no published Amazon or Microsoft shortlisting rules.

## Update log

- 2026-12-25: first version.
