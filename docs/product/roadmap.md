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
- [x] Fix the default AI model ID in `config/env.ts`. Done 24 Dec 2026. Replaced on 25 Dec 2026: AI now runs on Google Gemini only (`GEMINI_API_KEY`, `GEMINI_MODEL`, default `gemini-3.5-flash-lite` since 26 Dec 2026, when Google had retired `gemini-2.5-flash`), called over REST with no SDK.

Done when: no "ReachInbox" or "ONB" text is left in the UI, a Viewer gets `403` on every write route (tested), and the test email arrives with variables filled.

### S2 · Explainable sending (signature feature, done 24 Dec 2026)

- [x] **Email timeline** (#43, #44): an `EmailEvent` table. A database trigger writes one event for every insert and status change (queued, claimed, sent, cancelled or suppressed, retry, failed), whatever code path made it. The worker adds its decisions: held (campaign paused), waiting (send window, gap, daily limit, paused mailbox), hourly quota, pacing, and the mail server's reply. A wait that repeats updates one row. The email page shows the timeline in plain words. Done 24 Dec 2026.
- [x] **Failure explanations**: `domain/failureExplain.ts` maps SMTP codes and errors to a sentence and a next step, shown on a failed email and on the server's reply in the timeline. Done 24 Dec 2026.
- [x] **Preflight** (#05): `POST /api/campaigns/:id/preflight` returns eligible leads, skipped leads with the reason (suppressed, blocked domain, invalid, undeliverable domain, duplicate in another running campaign, missing variable without a fallback), mailbox problems, the first and last first-email times and the estimated end. The Review step shows it. Launch runs the same checks (`services/leadChecks.ts`) and the same planner, and stores each skipped lead's reason in `CampaignLead.stopReason`. Done 24 Dec 2026.
- [x] **Queue monitor** (#46): the Send Queue screen shows scheduled, waiting, sending and failed (last 7 days) counts per mailbox, plus the oldest waiting email and the worker's last reason for it. Done 24 Dec 2026.

Done when: every status change writes one event (integration test), and preflight and launch agree on the same fixture. Both are tested in `services/explainable.int.test.ts`.

### S3 · Campaign polish (done 25 Dec 2026)

- [x] Signatures in campaign emails, with variables (M10, M11): option `signatureId`, with `{{sender_name}}`, `{{sender_first_name}}` and `{{sender_email}}`. Done 25 Dec 2026.
- [x] Custom reply-to (M12): `Sender.replyTo`. Done 25 Dec 2026.
- [x] Quote the previous email in follow-ups (C28): option `quotePrevious`, only when the follow-up stays in the thread. Done 25 Dec 2026.
- [x] CC and BCC per step (C29), merged with the campaign's. Done 25 Dec 2026.
- [x] Bulk pause, resume, archive and delete (C07): `POST /api/campaigns/bulk`, with a result for each campaign. Done 25 Dec 2026.
- [x] Move leads to another campaign (C23), and move a campaign to another workspace (E18). Only leads that got no email move, so sent history stays. Done 25 Dec 2026.

Done when: a step sends with signature, quote, CC, BCC and reply-to, and moves keep the sent history. Tested in `services/campaignPolish.int.test.ts`.

### S4 · Mailbox health centre (done 25 Dec 2026)

- [x] Google mailbox by OAuth (M01): `/auth/google-mailbox`, Gmail over XOAUTH2, with the app password form kept beside it. In Google's testing mode a refresh token lasts 7 days, so the mailbox asks to sign in again after that. Done 25 Dec 2026.
- [x] Mailbox tags and bulk actions (M13, M14): `Sender.tags`, `POST /api/senders/bulk` with a result for each mailbox. A campaign can add every mailbox with a tag. Done 25 Dec 2026.
- [x] Health score from measured bounces, send errors, spam reports, replies and reply reading, with each part shown (M15, M16, D10). No score under 20 emails in 30 days. Spam reports come from feedback-loop (ARF) mail. Done 25 Dec 2026.
- [x] **Auto quarantine** (#47): a mailbox pauses itself after `QUARANTINE_FAILURES` failed sends in a row, or a 24-hour bounce spike (`QUARANTINE_BOUNCES`, `QUARANTINE_BOUNCE_PERCENT`). It writes a notification and a `sender.quarantined` webhook, and resumes only when a person clicks. A paused mailbox still reads replies. Done 25 Dec 2026.
- [x] Incident timeline per mailbox (#48): `SenderIncident`. Done 25 Dec 2026.
- [x] Spread sends across domains (M08), skip leads by provider, and show the security gateway (D17, D18). Done 25 Dec 2026.

Done when: five failed sends pause a mailbox with one notification, and resume clears it. Tested in `services/mailboxHealth.int.test.ts`.

### S5 · Smart scheduling (done 25 Dec 2026)

- [x] **Per-lead time zone** (#30): from a `timezone` (or `tz`) column, else guessed from the lead's location when the place has one zone. The window's hours apply in the lead's own time; daily limits keep the campaign's days. Done 25 Dec 2026.
- [x] **Holiday calendars** (#31): pick countries. No sends on their national public holidays, computed from rules in code (fixed dates, Easter, n-th weekday, weekend substitutes) with no outside call: US, GB, IE, CA, AU, DE, FR, ES, IT, NL, BR, IN. Done 25 Dec 2026.
- [x] **Out-of-office** (C22): an auto reply with a plain return date (at most `OUT_OF_OFFICE_MAX_DAYS` ahead) sets `CampaignLead.resumeAt`; the next step waits until then. A date that could mean two days is ignored. Done 25 Dec 2026.
- [x] Layered schedules (C12): extra windows on top of the main one. Done 25 Dec 2026.
- [x] **Company cap** (#21, #32): option `companyDailyCap`, counted per company domain across all campaigns on the UTC day (shared domains like gmail.com do not count). A lead in two running campaigns gets only one: launch skips it, and the send gate closes the race of two launches at once. Done 25 Dec 2026.

Done when: the gate waits for the lead's hours, a holiday and a return date, and the cap and the second campaign hold. Tested in `services/smartScheduling.int.test.ts` and `domain/smartSchedule.test.ts`.

### S6 · Branches and writing (done 25 Dec 2026)

- [x] **Branches** (C20, C21): a main-path step can carry a rule (opened, clicked, replied). A lead who meets it before the next email moves to branch B and gets its steps instead (`SequenceStep.branch`, `branchOn`, `CampaignLead.branch`; logic in `domain/branches.ts`). After the last main step, the first B step goes out only to leads who met the rule. Positions stay unique: main steps first, then B. Copy or move a step to the other path, or copy the rest of the main path into B. Launch refuses a B with no rule, a rule with no B, "replied" with Stop on reply on, and "opened" or "clicked" without tracking. Done 25 Dec 2026.
- [x] **Conditions in templates** (A07): `{% if company %}…{% else %}…{% endif %}` and `{% if not company %}`, nested, in subjects, bodies and the preview. A broken tag stops the launch with its reason. Done 25 Dec 2026.
- [x] **AI variants** (A08) and **AI language** (A16): `POST /api/ai/variant` writes a second wording of a step as a new A/B variant; drafts and variants take one of 21 languages. Done 25 Dec 2026.
- [x] **Content score with reasons** (A10, D13): 12 writing rules with fixed points; the score is 100 minus the points of each failed rule, and each lost point names its reason. It is a checklist, not a delivery forecast. Done 25 Dec 2026.

Done when: a lead who opened moves to branch B, one who did not stays on the main path, and the B step after the last main step goes only to leads who met the rule. Tested in `services/branches.int.test.ts`, `domain/branches.test.ts` and `domain/templateConditions.test.ts`.

### S7 · Research and enrichment (done 25 Dec 2026)

- [x] **Bring your own AI key** (#9): `PUT /api/ai/key` checks the key with Gemini's Models API, then stores it in `User.aiKey` encrypted with AES-256-GCM (`enc:v1:`), like the Slack token. Admins and owners only. `GET /api/ai` says whose key is used and never returns it. The workspace key wins over the server's `GEMINI_API_KEY`. Done 25 Dec 2026.
- [x] **Website research** (A11): `POST /api/leads/research` reads the lead's website (or the domain of a work email) through `safeHttp.fetchPage`: public addresses only, at most 3 redirects each checked again, at most `FETCH_MAX_BYTES`. `LeadResearch` keeps the title and a short summary: Gemini's when AI is on, else the page's own description. Done 25 Dec 2026.
- [x] **AI columns** (A13, A14, L25): a column has a name (its `{{variable}}`) and a prompt. Gemini writes one value per lead as a draft; a person approves, edits or rejects it. Only approved values go into the lead's custom fields. Done 25 Dec 2026.
- [x] **First line with its source** (A15, #11): the "first line from the website" preset writes `{{first_line}}` and keeps the page in `{{first_line_source}}`. Done 25 Dec 2026.

Research and AI values run on the BullMQ queue `tasks` in the worker, `ENRICH_CONCURRENCY` at a time. Every task is a PENDING row in PostgreSQL first, so a restart queues it again.

Done when: research fails for a private address and works through the guard, a draft reaches the lead only after approval, and the key is stored encrypted and never returned. Tested in `services/enrichment.int.test.ts` and `domain/pageFacts.test.ts`.

### S8 · Leads (done 25 Dec 2026)

- [x] **Google Sheets** (L15, L16): paste a sheet's share link on a lead list. SupMail reads its CSV export and adds or updates leads; a refresh never deletes a lead or blanks a value. Timed refreshes are BullMQ delayed jobs (`sheet:<id>:<due>`), at least `SHEET_REFRESH_MIN_HOURS` apart, planned again from PostgreSQL when the worker starts. Done 25 Dec 2026.
- [x] **Engagement filters** (L21) and **export by filter** (L22): opened, clicked, replied, bounced, in one campaign or any. `GET /api/leads/export` builds the CSV on the server, page by page, with custom columns and formula cells made harmless, up to `LEAD_EXPORT_MAX_ROWS`. Done 25 Dec 2026.
- [x] **Export history** (L29): `LeadExport` keeps who exported, when, how many and the filters; any export can run again. Done 25 Dec 2026.
- [x] **Plain-language search** (L02): `POST /api/leads/interpret` turns "CTOs in Berlin who opened" into filters with word rules, or with Gemini when asked. The filters show as chips. Words left over use PostgreSQL full-text search over lead fields, custom columns and website summaries. Short title words match whole words, so "CTO" does not find "Director". Done 25 Dec 2026.

Done when: a sheet refresh adds and updates without deleting, a stale timed job does nothing, and an export by "opened" has only those leads. Tested in `services/enrichment.int.test.ts`, `domain/sheets.test.ts` and `domain/leadQuery.test.ts`.

### S9 · Onebox and pipeline (done 25 Dec 2026)

- [x] **Knowledge base** (#5, I20): pages and FAQs per workspace in `KnowledgeEntry`, searched with PostgreSQL full-text search (GIN index). An AI answer lists the facts it used with a quote, and a quote is kept only if it is really in the fact. If the question needs a fact the base does not have, the thread goes to a person instead (a handoff card in the thread and a notification). Done 25 Dec 2026.
- [x] **Approval queue** (#8, I19): AI drafts are `ReplyDraft` rows in the Approvals folder. Approve (as written or edited) sends once through the normal reply path with idempotency key `draft:<id>`; two approvals at once send one email. A new draft or a manual reply supersedes the old one. Done 25 Dec 2026.
- [x] Calendar link (I21, setting `calendarUrl`) and snippets from the knowledge base FAQs (I22). Tone and grammar (I23, I24): `POST /api/ai/rewrite` with grammar, friendly, formal or shorter; the result is refused if any `{{variable}}` or link changed. Done 25 Dec 2026.
- [x] Custom tags (I16): add, rename (moves the tag on every thread), remove and colour in Settings › Onebox and Pipeline, and choose which tags count as interested and as meetings. Link an email to a lead (I29): `Thread.leadId` is set on ingest from the campaign lead or a lead with the same email, and can be linked, created or unlinked by hand. Done 25 Dec 2026.
- [x] **Mini pipeline** (#33): `Deal` with stage, value, owner, notes and won or lost, on the Pipeline screen. A tag with a stage opens a deal for the thread, or moves an open deal forward; it never moves a deal back or reopens a closed one. Done 25 Dec 2026.

Done when: an answer quotes only real facts, a question with no fact becomes a handoff, two parallel approvals send one email, and a tag opens and moves a deal. Tested in `services/oneboxPipeline.int.test.ts`, `services/replyDraft.int.test.ts` and `domain/rewrite.test.ts`.

### S10 · Analytics and alerts (done 25 Dec 2026)

- [x] CSV download (R17): `GET /api/analytics/export` builds the file on the server per day (every day in the range, empty days as 0), per campaign or per email account, with formula cells made harmless. Compare campaigns (R18): two to five side by side, all time, from the same counts as the campaign list. Done 25 Dec 2026.
- [x] Funnel: contacted and replied (people emailed in the dates, and who answered), positive (opportunities whose reply came in the dates), meeting (conversations started in the dates with a meeting tag) and won (deals closed as won in the dates). Each step is counted from stored rows; a rate shows only when the step before it is above 0. Done 25 Dec 2026.
- [x] Web push (I32): `PushSubscription` per person, workspace and browser; every notification also goes to those browsers through `web-push` with the server's VAPID keys. A browser the push service forgot (404, 410) or a person who left the workspace is removed. Without keys the switch is hidden. Slack alert for known website visitors (L28): a switch per site; at most one alert per lead and site every `VISITOR_ALERT_HOURS` (Redis `SET NX`). Done 25 Dec 2026.

Done when: each funnel step counts only rows in the dates, a campaign named like a formula exports harmless, a viewer can turn push on for their own browser, and three visits at once post one Slack alert. Tested in `services/analyticsAlerts.int.test.ts`.

### S11 · Developers (done 25 Dec 2026)

- [x] **MCP server** (E03): `POST /mcp`, JSON-RPC over streamable HTTP without sessions, API keys only. The 23 tools come from one action list (`domain/actions.ts`); each tool is one call to the same API with the same key, so roles, scopes, audit and rate limits apply unchanged. Done 25 Dec 2026.
- [x] Scoped API keys (#53): READ (GET only), WRITE (changes, no email) and SEND. Launch, resume, test emails, adding or moving leads into a campaign, replies and approving AI answers need SEND. A key is checked against its maker's role first. Keys made before scopes kept send rights. Done 25 Dec 2026.
- [x] Webhook replay (#54): one delivery, or every failed delivery since a time (up to 500), sent again as new deliveries that name the original. A failure already replayed and delivered is not sent a third time. Done 25 Dec 2026.
- [x] Guides for n8n, Zapier, Make, Pabbly and Activepieces (E05–E10) in [`docs/guides/automation.md`](../guides/automation.md). HubSpot sync with the user's own private app (E11): the token is checked and stored encrypted; interested leads become contacts through `HubspotSync` rows on the tasks queue, rebuilt from PostgreSQL at worker start. Done 25 Dec 2026.

Done when: a read key cannot write, a write key cannot send, a viewer's send key cannot write, MCP tools obey the same rules, a replay keeps the original, and a HubSpot outage leaves the row waiting. Tested in `services/developers.int.test.ts` and `domain/actions.test.ts`.

### S12 · Command centre and moving in (done 25 Dec 2026)

- [x] **Command centre** (#01): type what you want ("pause every campaign sending from sales@") and see a plan built from the same action list as the MCP server (`domain/actions.ts`). Rules handle pause, resume, launch, block and create without AI; with an AI key, anything else is planned by the model, but only from that list, and every step is checked again. Nothing runs until the person who made the plan approves it. One approval wins (`DRAFT` to `RUNNING` in one update); each step is an API call with the person's own session, so role, audit and limits apply; the first error stops the plan. Session only, never an API key. A plan with no steps is already closed. Done 25 Dec 2026.
- [x] **Move-in assistant** (#15): upload a CSV from another tool, check the guessed column mapping, and bring in leads (optionally into a list), unsubscribed and bounced addresses (with their reason) or blocked domains. It goes through the same services as adding by hand, so suppressions still stop sequences and a repeat of the file changes nothing. Up to 5,000 rows per file; bad rows are listed by spreadsheet row. Done 25 Dec 2026.
- [x] Hardening: `routes/isolation.int.test.ts` calls every route that takes an id, as a stranger, with real ids from another workspace (more than 70 routes) and reads every list route. Nothing may succeed, leak or change. It found two routes (`GET /api/webhooks/:id/deliveries`, `GET /api/ai-columns/:id/values`) that answered 200 with an empty list for an id that is not yours; both now answer 404. The load test and the full integration suite were run again on the demo database and on a throwaway schema.

Not built: importing campaigns from another tool. No tool gives a format we could read without guessing, so a campaign import would be invented behaviour.

Known: `pnpm loadtest` can report "sender spacing" by a few milliseconds on a busy machine. The start time is stamped one database round trip after the Redis reservation, and the check allows 5 ms of that. Every email is still sent exactly once.

Done when: a plan runs once and only after its maker approves, a stranger's ids do nothing on any route, and a file moved in twice adds nothing the second time. Tested in `services/commandMoveIn.int.test.ts`, `routes/isolation.int.test.ts` and `domain/commandPlan.test.ts`.

### After S12 (done 26 Dec 2026)

- [x] **Invite emails** (E15): a person without an account gets an invite that ends after `INVITE_DAYS`. It leaves from the account mail server, or else from a connected mailbox of the workspace or the inviter. When neither can send, the screen says so and shows the link to share. The link gives the membership only, never proof of the address. Tested in `routes/workspaceInvites.int.test.ts`.
- [x] **Delete a workspace** (E14): the owner only, never the personal one, and not while an email is being sent. Tested in `services/workspaceDelete.int.test.ts`.
- [x] **Webhook replay** (#54) no longer sends an event twice when SupMail still has tries left for it. Tested in `services/developers.int.test.ts`.

- [x] **AI Assistant** (A18–A20): the page `/ai` opens after a key is saved. A person writes one goal; seven steps then work one after another in the `tasks` worker: Researcher, Strategist, Lead scout, Writer, Reviewer (sends bad emails back at most `AI_AGENT_MAX_REVISIONS` times), Personaliser and Builder. The result is a draft campaign; nothing is sent until a person launches it. State is one `AgentRun` row, so a restart or a busy Gemini costs one step at most (ADR 0009). The page also reads the website into facts, and turns reply sorting and prepared answers on. AI Columns have a Fill button, the editor writes a whole sequence, the Onebox can summarise a conversation, and the launch check warns about text in [brackets]. Tested in `services/campaignAgent/campaignAgent.int.test.ts` and `domain/draftCheck.test.ts`.

## Not planned

Each of these needs paid data, breaks provider rules, or does not fit a free personal product on a 1 GB server: contact database and email reveal, warm-up networks, LinkedIn bots, SMS and calling, done-for-you mailboxes, white label, plans and billing, spam-filter scoring services, our own mail servers, Kubernetes and microservices.
