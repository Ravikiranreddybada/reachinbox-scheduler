# SupMail roadmap

What is left to build, in order. Each slice ships on its own, keeps the test suite green, and is checked in the browser on the demo stack before the next one starts.

Status of every item: [features.md](features.md).

## How SupMail stands out

Many tools already offer AI writing and an inbox, so those alone do not set SupMail apart. SupMail aims to stand out in six ways:

1. **Every email explains itself.** Open any email to see a timeline: when it was queued, why it waited, which check stopped it, what the mail server answered. No other tool in the research shows this.
2. **Preflight before launch.** A campaign shows who will get mail, who will be skipped and why, and when the last email will go out, all before you press Publish.
3. **Safe by default.** Mailboxes that start bouncing or failing pause themselves, with a clear reason and a one-click fix. Unsubscribes and suppressions always win over the schedule.
4. **Sends at the right local time.** Each lead gets mail in their own time zone, skips public holidays and waits out out-of-office replies.
5. **AI with sources, never alone.** AI first lines and replies show where each fact came from, and nothing AI-written is sent without approval.
6. **Free and open to developers.** API, webhooks and an MCP server for every user, with no plan or credit limits.

## Rules every slice keeps

- SupMail is free. No plans, credits, paywalls or upgrade banners.
- One send path: an `Email` row through `processDelivery`. No cron. Limits come from env.
- No invented numbers. A screen shows only data we measured, or it shows nothing.
- Every setting must change behaviour. If it does nothing, it does not ship.
- The server has 1 GB RAM. No new long-running service: no Python service, no Elasticsearch on the server, no vector database. Search and retrieval use PostgreSQL full-text search.
- AI is optional. Every screen works without an AI key, and AI output is a draft until a person approves it.

## Slices

### S1 · Brand and basics (done 24 Dec 2026)

- [x] Rename the product to **SupMail** everywhere the user sees it, using the new logo ([brand.md](brand.md)). Done 24 Dec 2026.
- [x] Install as an app (PWA manifest and icons). Done 24 Dec 2026.
- [x] **Test email** (C30): send step 1 to yourself with a sample lead's variables filled in. Done 24 Dec 2026.
- [x] **Workspace roles** (E16): Owner, Admin, Member, Viewer. Viewers cannot send or change settings, and the API enforces it. Done 24 Dec 2026.
- [x] **Audit log**: who changed campaigns, mailboxes, members, keys and settings, and when. Done 24 Dec 2026.
- [x] Fix the default AI model ID in `config/env.ts` (now `claude-opus-5-5`). Done 24 Dec 2026.

Done when: no "ReachInbox" or "ONB" text is left in the UI, a Viewer gets `403` on every write route (tested), and the test email arrives with variables filled.

### S2 · Explainable sending (signature feature, done 24 Dec 2026)

- [x] **Email timeline** (#43, #44): an `EmailEvent` table. A database trigger writes one event for every insert and status change (queued, claimed, sent, cancelled or suppressed, retry, failed), whatever code path made it. The worker adds its decisions: held (campaign paused), waiting (send window, gap, daily limit, paused mailbox), hourly quota, pacing, and the mail server's reply. A wait that repeats updates one row. The email page shows the timeline in plain words. Done 24 Dec 2026.
- [x] **Failure explanations**: `domain/failureExplain.ts` maps SMTP codes and errors to a sentence and a next step, shown on a failed email and on the server's reply in the timeline. Done 24 Dec 2026.
- [x] **Preflight** (#05): `POST /api/campaigns/:id/preflight` returns eligible leads, skipped leads with the reason (suppressed, blocked domain, invalid, undeliverable domain, duplicate in another running campaign, missing variable without a fallback), mailbox problems, the first and last first-email times and the estimated end. The Review step shows it. Launch runs the same checks (`services/leadChecks.ts`) and the same planner, and stores each skipped lead's reason in `CampaignLead.stopReason`. Done 24 Dec 2026.
- [x] **Queue monitor** (#46): the Send Queue screen shows scheduled, waiting, sending and failed (last 7 days) counts per mailbox, plus the oldest waiting email and the worker's last reason for it. Done 24 Dec 2026.

Done when: every status change writes one event (integration test), and preflight and launch agree on the same fixture. Both are tested in `services/explainable.int.test.ts`.

### S3 · Campaign polish

- Signatures in campaign emails, with variables (M10, M11).
- Custom reply-to (M12).
- Quote the previous email in follow-ups (C28).
- CC and BCC per step (C29).
- Bulk pause, resume, archive and delete (C07).
- Move leads to another campaign (C23), and move a campaign to another workspace (E18).

### S4 · Mailbox health centre

- Google mailbox by OAuth (M01). For a personal app, this works in Google's testing mode.
- Mailbox tags, groups and bulk actions (M13, M14).
- Health score from measured bounces, send errors, complaints and replies, with each part shown (M15, M16, D10).
- **Auto quarantine** (#47): a mailbox pauses itself after N failures or a bounce spike. N comes from env. It writes a notification and resumes only when a person clicks.
- Incident timeline per mailbox (#48).
- Spread sends across domains (M08), skip leads by provider, and show the security gateway (D17, D18).

### S5 · Smart scheduling

- **Per-lead time zone** (#30): from a `timezone` column, or guessed from the lead's location. The campaign window applies in the lead's own time.
- **Holiday calendars** (#31): pick countries. No sends on their public holidays. Dates ship as a JSON file in the repo, with no outside call.
- **Out-of-office** (C22): an auto reply with a return date moves that lead's next step to after the date.
- Layered schedules (C12).
- **Company cap** (#21, #32): at most N contacts per company domain per day, and no lead in two active campaigns at once.

### S6 · Branches and writing

- Branches (C20, C21): "if opened / clicked / replied, go to branch B". Copy and move branches.
- Conditions in templates (A07): `{% if company %}…{% endif %}`.
- AI variants (A08) and an AI language choice (A16).
- Content score that lists the reason for each point lost (A10, D13).

### S7 · Research and enrichment

- **Bring your own AI key** (#9): per workspace, stored encrypted (AES-256-GCM, as for the Slack token), never sent to the browser.
- Website research (A11): fetch the lead's site through `safeHttp` and save a short summary.
- AI columns with a custom prompt (A13, A14, L25).
- Per-lead first line with its source link (A15, #11).

### S8 · Leads

- Google Sheets import from a shared link, then a refresh on a BullMQ delayed job (L15, L16).
- Engagement filters (opened, clicked, replied, bounced), and export by filter (L21, L22).
- Export history (L29).
- Plain-language search over your own leads (L02).

### S9 · Onebox and pipeline

- **Knowledge base** (#5, I20): pages and FAQs per workspace, searched with PostgreSQL full-text search. AI replies quote the facts they use, and pass the thread to a person if no fact covers the question.
- **Approval queue** (#8, I19): AI drafts wait in one list for approve, edit or reject.
- Calendar link and snippets (I21, I22). Tone and grammar (I23, I24).
- Custom tags (I16). Link an email to a lead (I29).
- **Mini pipeline** (#33): deal stages, value, owner, notes and won or lost, fed from Onebox tags.

### S10 · Analytics and alerts

- CSV download (R17). Compare campaigns side by side (R18).
- Funnel: contacted, replied, positive, meeting, won, using measured counts only.
- Web push notifications (I32). Slack alert for known website visitors (L28).

### S11 · Developers

- **MCP server** (E03): the same actions as the API, using the same API keys and roles. Sends need a key with send rights.
- Scoped API keys (#53): read only, write, send.
- Webhook replay (#54).
- Guides for n8n, Zapier and Make through webhooks (E05–E10). HubSpot sync with the user's own HubSpot app (E11).

### S12 · Command centre and moving in

- **Command centre** (#01): type what you want ("pause every campaign sending from sales@") and see a plan built from API calls. Nothing runs until you approve it.
- **Move-in assistant** (#15): CSV import with field mapping for leads, suppressions and blocked domains from other tools. Imported campaigns start paused.
- Hardening: a tenant isolation test for every route, and load and restart tests run again.

## Not planned

Each of these needs paid data, breaks provider rules, or does not fit a free personal product on a 1 GB server: contact database and email reveal, warm-up networks, LinkedIn bots, SMS and calling, done-for-you mailboxes, white label, plans and billing, spam-filter scoring services, our own mail servers, Kubernetes and microservices.
