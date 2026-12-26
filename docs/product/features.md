# SupMail feature inventory

The status of every capability in the competitive research (24 Dec 2026), checked against the code on branch `feat/supmail`.

| Mark | Meaning                                           |
| ---- | ------------------------------------------------- |
| ✅   | Built and tested                                  |
| 🟡   | Partly built. The note says what is missing       |
| ⬜   | Not built yet. It is in the [roadmap](roadmap.md) |
| ⛔   | We will not build it. The note says why           |

Priority: **P0** core, **P1** competitive, **P2** later. S1…S12 are roadmap slices.

SupMail is free. By project rule, every pricing, plan, credit and invoice item in the research is ⛔.

## 1. Mailboxes and domains

| ID  | Capability                       | Status | Pri | Notes                                                                              |
| --- | -------------------------------- | ------ | --- | ---------------------------------------------------------------------------------- |
| M01 | Google mailbox by OAuth          | ✅     | P0  | `routes/mailboxOAuth.ts`, Gmail scope over XOAUTH2. Needs `GOOGLE_CLIENT_ID`. S4   |
| M02 | Microsoft mailbox by OAuth       | ✅     | P0  | `routes/mailboxOAuth.ts`, needs `MICROSOFT_CLIENT_ID`                              |
| M03 | Custom SMTP/IMAP                 | ✅     | P0  | `routes/senders.ts`                                                                |
| M04 | App-password connection          | ✅     | P1  | Google app password form, kept beside Google sign-in                               |
| M05 | Bulk mailbox import (CSV)        | ✅     | P1  | `components/accounts/csv.ts`                                                       |
| M06 | Many sending accounts            | ✅     | P0  |                                                                                    |
| M07 | Mailbox rotation                 | ✅     | P0  | `CampaignSender`. A lead keeps one sender                                          |
| M08 | Domain rotation                  | ✅     | P1  | Option `spreadDomains`: domains take turns, then their mailboxes. S4               |
| M09 | Per-account daily limit          | ✅     | P0  | `Sender.dailyLimit`                                                                |
| M10 | Sender signatures                | ✅     | P0  | Campaign option `signatureId`, added under every step. S3                          |
| M11 | Signature variables              | ✅     | P1  | `{{sender_name}}`, `{{sender_first_name}}`, `{{sender_email}}` and lead fields. S3 |
| M12 | Custom reply-to                  | ✅     | P1  | `Sender.replyTo`. S3                                                               |
| M13 | Mailbox tags and groups          | ✅     | P1  | `Sender.tags`, tag filter, "add every account tagged" in a campaign. S4            |
| M14 | Mailbox bulk actions             | ✅     | P1  | `POST /api/senders/bulk`: pause, resume, limit, tag, untag, delete. S4             |
| M15 | Mailbox health score             | ✅     | P1  | `domain/healthScore.ts`: bounces, errors, spam reports, replies, reading. S4       |
| M16 | Domain health score              | ✅     | P1  | DNS records plus the measured mail of its mailboxes. S4                            |
| M17 | DNS check (SPF, DKIM, DMARC, MX) | ✅     | P0  | `GET /api/senders/:id/dns`                                                         |
| M18 | Tracking domain check            | ✅     | P1  | `PUT /api/senders/:id/tracking-domain`                                             |
| M19 | Connection error watch           | ✅     | P0  | `Sender.imapError`, shown in the table                                             |
| M20 | Done-for-you mailboxes           | ⛔     | P2  | Needs a paid reseller and payments                                                 |
| M21 | Preconfigured domains            | ⛔     | P2  | Same reason                                                                        |
| M22 | Pre-warmed mailboxes             | ⛔     | P2  | Same reason                                                                        |
| M23 | Domain forwarding                | ⛔     | P2  | Belongs at the domain registrar                                                    |

## 2. Campaigns and sequences

| ID  | Capability                    | Status | Pri | Notes                                                                      |
| --- | ----------------------------- | ------ | --- | -------------------------------------------------------------------------- |
| C01 | Create campaign               | ✅     | P0  | 5-step builder                                                             |
| C02 | Many steps                    | ✅     | P0  |                                                                            |
| C03 | Automatic follow-ups          | ✅     | P0  | `services/sequence.ts`                                                     |
| C04 | Drafts                        | ✅     | P0  |                                                                            |
| C05 | Start, pause, resume          | ✅     | P0  | Worker and reconciler both honour pause                                    |
| C06 | Duplicate                     | ✅     | P1  |                                                                            |
| C07 | Bulk campaign actions         | ✅     | P1  | `POST /api/campaigns/bulk`: pause, resume, archive, delete. S3             |
| C08 | Campaign tags                 | ✅     | P1  |                                                                            |
| C09 | Start and end dates           | ✅     | P0  |                                                                            |
| C10 | Time-zone schedule            | ✅     | P0  | Campaign zone, or each lead's own zone with `leadTimezone`. S5             |
| C11 | Sending window                | ✅     | P0  |                                                                            |
| C12 | Layered schedules             | ✅     | P1  | `schedule.windows`: more windows, joined where they overlap. S5            |
| C13 | Saved schedule templates      | ✅     | P1  | `ScheduleTemplate`                                                         |
| C14 | Gap between emails            | ✅     | P0  | `gapMinutes`                                                               |
| C15 | Campaign daily limit          | ✅     | P0  |                                                                            |
| C16 | New leads per day             | ✅     | P1  | `maxNewLeadsPerDay`                                                        |
| C17 | New leads or follow-ups first | ✅     | P1  | `prioritizeNewLeads`                                                       |
| C18 | Choose senders                | ✅     | P0  |                                                                            |
| C19 | Stop on reply                 | ✅     | P0  | Also stops on a reply from the same company domain                         |
| C20 | Behaviour subsequences        | ✅     | P1  | Branch rules opened, clicked, replied. `domain/branches.ts`. S6            |
| C21 | Copy or move subsequences     | ✅     | P1  | Copy or move a step between paths; copy the main path into B. S6           |
| C22 | Out-of-office rescheduling    | ✅     | P1  | `domain/outOfOffice.ts` reads the return date; `CampaignLead.resumeAt`. S5 |
| C23 | Move leads between campaigns  | ✅     | P1  | `POST /api/campaigns/:id/leads/move`, only leads with no email sent. S3    |
| C24 | A/B and multivariant tests    | ✅     | P1  | `StepVariant`                                                              |
| C25 | Auto-pick the winner          | ✅     | P1  | Follow-up steps only. The UI says so                                       |
| C26 | Plain-text mode               | ✅     | P0  | All steps or first step                                                    |
| C27 | HTML email                    | ✅     | P1  |                                                                            |
| C28 | Quote the previous email      | ✅     | P1  | Option `quotePrevious`. S3                                                 |
| C29 | CC/BCC per lead and step      | ✅     | P2  | Per campaign and per step. S3                                              |
| C30 | Test email before launch      | ✅     | P0  | `POST /api/campaigns/:id/test`. Hidden TEST campaign, no lead touched      |
| C31 | Positive reply alerts         | ✅     | P1  | Notification, webhook, Slack                                               |
| C32 | Bounce protection             | ✅     | P0  | `bounceThreshold`                                                          |

## 3. Writing and personalisation

| ID  | Capability                  | Status | Pri | Notes                                                                 |
| --- | --------------------------- | ------ | --- | --------------------------------------------------------------------- |
| A01 | AI email writing            | ✅     | P0  | Needs a Gemini key, per workspace or on the server                    |
| A02 | AI sequence writing         | ✅     | P1  | Whole sequence: `POST /api/ai/steps`. One email: `/api/ai/sequence`   |
| A03 | Email templates             | ✅     | P0  |                                                                       |
| A04 | Sequence templates          | ✅     | P1  | Starters in `lib/starters.ts`                                         |
| A05 | Variables                   | ✅     | P0  | `{{firstName}}` and custom columns                                    |
| A06 | Fallbacks                   | ✅     | P0  | `{{firstName\|there}}`                                                |
| A07 | Conditions in templates     | ✅     | P1  | `{% if %}`, `{% else %}`, `{% if not %}`, nested. S6                  |
| A08 | AI variants                 | ✅     | P1  | `POST /api/ai/variant` adds a variant. S6                             |
| A09 | Spintax                     | ✅     | P2  | `domain/spintax.ts`                                                   |
| A10 | Content score               | ✅     | P1  | 12 rules with points; each lost point names its reason. S6            |
| A11 | Enrich from website         | ✅     | P1  | `LeadResearch` through `safeHttp.fetchPage`. S7                       |
| A12 | Enrich from LinkedIn        | ⛔     | P1  | LinkedIn forbids scraping. Users can paste profile text into a column |
| A13 | Custom AI enrichment prompt | ✅     | P1  | `AiColumn.prompt`. S7                                                 |
| A14 | AI columns                  | ✅     | P1  | Drafts approved by a person, then `{{name}}`. S7                      |
| A15 | Per-lead AI first line      | ✅     | P1  | `{{first_line}}` with `{{first_line_source}}`. S7                     |
| A16 | Many languages              | ✅     | P1  | Any text works; AI drafts in 21 languages. S6                         |
| A17 | Rich text and images        | ✅     | P2  | Tiptap editor                                                         |
| A18 | Campaign agents             | ✅     | P1  | One goal in, a checked draft campaign out. `AgentRun`, page `/ai`     |
| A19 | Learn my business           | ✅     | P1  | Website to facts, saved by a person. `POST /api/ai/business`          |
| A20 | Conversation summary        | ✅     | P1  | `POST /api/ai/summary`, on request, not stored                        |

## 4. Leads

| ID      | Capability                      | Status | Pri | Notes                                                                    |
| ------- | ------------------------------- | ------ | --- | ------------------------------------------------------------------------ |
| L01     | B2B contact database            | ⛔     | P2  | Needs a paid data licence. Lead Finder searches your own leads           |
| L02     | Plain-language lead search      | ✅     | P1  | Word rules or Gemini, then PostgreSQL full-text search. S8               |
| L03–L06 | Title, industry, place, company | ✅     | P1  | Over your own leads                                                      |
| L07     | Saved searches                  | ✅     | P1  |                                                                          |
| L08     | Recent searches                 | ✅     | P1  |                                                                          |
| L09     | Reveal email                    | ⛔     | P1  | Needs a data provider                                                    |
| L10     | Bulk export                     | ✅     | P0  | `components/leads/export.ts`                                             |
| L11     | Skip leads already added        | ✅     | P0  |                                                                          |
| L12–L14 | CSV, manual, drag and drop      | ✅     | P0  |                                                                          |
| L15     | Google Sheets import            | ✅     | P1  | Shared link, CSV export. S8                                              |
| L16     | Google Sheets sync              | ✅     | P1  | BullMQ delayed job; adds and updates only. S8                            |
| L17–L18 | Lead lists                      | ✅     | P0  |                                                                          |
| L19     | Custom columns                  | ✅     | P0  | `Lead.custom`                                                            |
| L20     | Lead status                     | ✅     | P0  | `CampaignLeadStatus`                                                     |
| L21     | Engagement filters              | ✅     | P1  | Opened, clicked, replied, bounced, per campaign. S8                      |
| L22     | Export by status                | ✅     | P1  | Server CSV, `GET /api/leads/export`. S8                                  |
| L23     | Email check                     | ✅     | P0  | Syntax, MX, disposable domains. `POST /api/leads/check`                  |
| L24     | Check history                   | 🟡     | P1  | Last result is kept. No credits, by design                               |
| L25     | AI enrichment                   | ✅     | P1  | AI columns and website summaries. S7                                     |
| L26     | Website visitors                | ✅     | P2  | First-party script. Shows known leads only                               |
| L27     | Visitor views                   | 🟡     | P2  | One view per site                                                        |
| L28     | Visitor Slack alert             | ✅     | P2  | Per site switch; once per lead and site every `VISITOR_ALERT_HOURS`. S10 |
| L29     | Export history                  | ✅     | P1  | `LeadExport`, run again. S8                                              |

## 5. Onebox (unified inbox)

| ID      | Capability                                                             | Status | Pri | Notes                                                                                                                  |
| ------- | ---------------------------------------------------------------------- | ------ | --- | ---------------------------------------------------------------------------------------------------------------------- |
| I01–I07 | Inbox, threads, folders, unread, awaiting, drafts, sent, done, archive | ✅     | P0  |                                                                                                                        |
| I08     | Bulk archive and delete                                                | ✅     | P1  | `PATCH /api/threads`                                                                                                   |
| I09–I12 | Search; filter by campaign, account, date                              | ✅     | P0  |                                                                                                                        |
| I13     | Lead details beside the thread                                         | ✅     | P0  |                                                                                                                        |
| I14–I15 | AI sorting, interested / not                                           | ✅     | P1  | Rules first, AI when a key is set                                                                                      |
| I16     | Custom tags                                                            | ✅     | P1  | Add, rename, remove and colour tags in Settings › Onebox and Pipeline; choose which count as interested or meeting. S9 |
| I17     | Meeting tags                                                           | ✅     | P1  |                                                                                                                        |
| I18     | AI reply drafts                                                        | ✅     | P1  | `services/replyDraft.ts`                                                                                               |
| I19     | AI reply agent with triggers                                           | ✅     | P1  | Drafts wait in the Approvals folder; nothing sends until a person approves. `ReplyDraft`, S9                           |
| I20     | Business facts for replies                                             | ✅     | P1  | Knowledge base with PostgreSQL full-text search; answers quote their facts or pass the thread to a person. S9          |
| I21     | Calendar link                                                          | ✅     | P1  | Setting `calendarUrl`: a button in the reply editor, and AI answers offer it. S9                                       |
| I22     | FAQ snippets                                                           | ✅     | P1  | Knowledge base FAQs insert from the Snippets menu. S9                                                                  |
| I23–I24 | Tone and grammar                                                       | ✅     | P1  | `POST /api/ai/rewrite`: grammar, friendly, formal, shorter; refused if a variable or link changes. S9                  |
| I25     | Scheduled replies                                                      | ✅     | P0  |                                                                                                                        |
| I26     | Reminders                                                              | ✅     | P1  | `Thread.remindAt`                                                                                                      |
| I27     | Reply templates                                                        | ✅     | P1  | Shared `Template` table                                                                                                |
| I28     | Attachments                                                            | ✅     | P1  |                                                                                                                        |
| I29     | Link an email to a lead                                                | ✅     | P1  | `Thread.leadId`, set on ingest by campaign or email; link, create or unlink by hand. S9                                |
| I30     | Keyboard shortcuts                                                     | ✅     | P2  |                                                                                                                        |
| I31     | Phone layout and install (PWA)                                         | ✅     | P1  | `app/manifest.ts`, icons in `public/icons`. `public/sw.js` shows push only; it caches nothing                          |
| I32     | Push notifications                                                     | ✅     | P1  | Web push with VAPID keys from env; each person turns it on per browser in Notifications. S10                           |

## 6. Deliverability

| ID      | Capability                         | Status | Pri | Notes                                                                    |
| ------- | ---------------------------------- | ------ | --- | ------------------------------------------------------------------------ |
| D01–D04 | Warm-up network                    | ⛔     | P2  | Fake engagement breaks Google and Yahoo sender rules. We ship slow start |
| —       | Slow start (ramp)                  | ✅     | P1  | `domain/ramp.ts`: the daily limit grows step by step                     |
| D05–D09 | DNS, SPF, DKIM, DMARC, MX          | ✅     | P0  |                                                                          |
| D10     | Domain reputation score            | ✅     | P1  | Domain score in the DNS dialog. S4                                       |
| D11     | Soft and hard bounces              | ✅     | P0  | 550/551/553/554 suppress the address                                     |
| D12     | Pause after many bounces           | ✅     | P0  |                                                                          |
| D13     | Content risk check                 | ✅     | P1  | See A10                                                                  |
| D14     | Inbox placement test               | ✅     | P1  | Uses your own seed inboxes                                               |
| D15     | Spam filter score                  | ⛔     | P1  | Needs a paid filter service. The placement test shows real folders       |
| D16     | Provider matching                  | ✅     | P2  | `matchProvider`                                                          |
| D17     | Skip by provider                   | ✅     | P2  | Option `skipProviders`: Google, Microsoft, other, gateway. S4            |
| D18     | Security gateway detection         | ✅     | P2  | `MailDomain.gateway` from MX hosts, shown in preflight. S4               |
| D19     | Block lists                        | ✅     | P0  | Suppressions and blocked domains                                         |
| D20     | Unsubscribe link                   | ✅     | P0  |                                                                          |
| D21     | One-click unsubscribe header       | ✅     | P0  | RFC 8058 `List-Unsubscribe-Post`                                         |
| D22     | Unsubscribe on "remove me" replies | ✅     | P0  | Reply intent rules                                                       |
| D23     | Lead check                         | ✅     | P0  | See L23                                                                  |

## 7. Analytics

| ID      | Capability                                                 | Status | Pri | Notes                                                                     |
| ------- | ---------------------------------------------------------- | ------ | --- | ------------------------------------------------------------------------- |
| R01–R02 | Overall and per campaign                                   | ✅     | P0  |                                                                           |
| R03     | Per mailbox                                                | ✅     | P1  | Accounts tab                                                              |
| R04–R11 | Contacted, sent, opens, clicks, replies, positive, bounces | ✅     | P0  |                                                                           |
| R12–R13 | Opportunity value                                          | ✅     | P1  | `prospectValue`                                                           |
| R14     | Leave out auto replies                                     | ✅     | P1  | Global setting                                                            |
| R15–R16 | Date and campaign filters                                  | ✅     | P0  |                                                                           |
| R17     | Download analytics                                         | ✅     | P1  | Server CSV per day, campaign or account: `GET /api/analytics/export`. S10 |
| R18     | Compare campaigns                                          | ✅     | P1  | Two to five side by side: `GET /api/analytics/compare`. S10               |

## 8. Integrations, developers, admin

| ID      | Capability                              | Status | Pri | Notes                                                                                         |
| ------- | --------------------------------------- | ------ | --- | --------------------------------------------------------------------------------------------- |
| E01     | REST API                                | ✅     | P0  | API keys with a scope (read, write, send), `docs/api/openapi.yaml`                            |
| E02     | Webhooks                                | ✅     | P0  | Signed, with a delivery log and replay. S11                                                   |
| E03     | MCP server                              | ✅     | P1  | `POST /mcp`, each tool is one API call with the same key and scope. S11                       |
| E04     | Slack                                   | ✅     | P1  | OAuth                                                                                         |
| E05–E10 | n8n, Zapier, Make, Pabbly, Activepieces | ✅     | P1  | Webhooks and API keys; steps per tool in [the automation guide](../guides/automation.md). S11 |
| E11     | HubSpot                                 | ✅     | P1  | Own private app token, encrypted; interested leads become contacts through PENDING rows. S11  |
| E12–E13 | GoHighLevel, Clay                       | 🟡     | P2  | Through webhooks                                                                              |
| E14     | Many workspaces                         | ✅     | P0  | The owner can delete an extra one. `services/workspaceDelete.ts`                              |
| E15     | Team invites                            | ✅     | P0  | Add a member, or invite a new person by email. `services/workspaceInvites.ts`                 |
| E16     | Roles and permissions                   | ✅     | P0  | Owner, Admin, Member, Viewer. `lib/roles.ts`; audit log in Settings                           |
| E17     | White label                             | ⛔     | P2  | Not needed for a free personal product                                                        |
| E18     | Move campaign to workspace              | ✅     | P1  | `POST /api/campaigns/:id/move`. S3                                                            |
| E19–E21 | Plans, credits, invoices                | ⛔     | —   | SupMail is free                                                                               |
| E22     | Guided start                            | ✅     | P0  | Home checklist                                                                                |
| E23     | Shared templates                        | ✅     | P1  | Templates belong to the workspace                                                             |
| E24     | User preferences                        | ✅     | P1  | Theme and defaults                                                                            |

## SupMail's own features

These come from "How SupMail stands out" in the [roadmap](roadmap.md).

| ID  | Capability             | Status | Pri | Notes                                                                                                                                |
| --- | ---------------------- | ------ | --- | ------------------------------------------------------------------------------------------------------------------------------------ |
| #43 | Email timeline         | ✅     | P0  | `EmailEvent`: a trigger writes status changes, the worker writes its decisions. S2                                                   |
| #44 | Why an email waited    | ✅     | P0  | Held, send window, gap, daily limit, hourly quota, pacing, each with the time. S2                                                    |
| —   | Failure explanations   | ✅     | P0  | `domain/failureExplain.ts`: SMTP code or error to a sentence and a next step. S2                                                     |
| #05 | Preflight              | ✅     | P0  | `POST /api/campaigns/:id/preflight`; launch runs the same `leadChecks` and planner; warns about mailboxes that are not connected. S2 |
| #46 | Queue monitor          | ✅     | P1  | Send Queue screen, `GET /api/queue`. S2                                                                                              |
| #47 | Auto quarantine        | ✅     | P0  | Pauses a mailbox after `QUARANTINE_FAILURES` send failures or a bounce spike; a person resumes it. S4                                |
| #48 | Incident timeline      | ✅     | P1  | `SenderIncident`, `GET /api/senders/:id/incidents`. S4                                                                               |
| #30 | Per-lead time zone     | ✅     | P0  | `domain/leadZone.ts`: timezone column, else the location. S5                                                                         |
| #31 | Holiday calendars      | ✅     | P1  | `domain/holidays.ts`: national rules in code for 12 countries. S5                                                                    |
| #21 | Company cap            | ✅     | P1  | Option `companyDailyCap`, counted across campaigns per UTC day. S5                                                                   |
| #32 | One campaign per lead  | ✅     | P1  | Launch skips the lead, and the gate stops a second campaign's first email. S5                                                        |
| #9  | Your own AI key        | ✅     | P1  | Per workspace, AES-256-GCM in `User.aiKey`, checked with Gemini first, never returned. S7                                            |
| #11 | First line with source | ✅     | P1  | AI column preset `first_line`; the page is kept in `first_line_source`. S7                                                           |
| #5  | Knowledge base         | ✅     | P1  | `KnowledgeEntry`, GIN full-text index; quotes are checked against the fact text. S9                                                  |
| #8  | Approval queue         | ✅     | P1  | `GET /api/reply-drafts`; approve sends once (idempotency key `draft:<id>`). S9                                                       |
| #33 | Mini pipeline          | ✅     | P1  | `Deal`: stages, value, owner, notes, won or lost; tags open and move deals forward. S9                                               |
| —   | Funnel                 | ✅     | P1  | Contacted, replied, positive, meeting, won, each counted from stored rows in the dates. S10                                          |
| #53 | Scoped API keys        | ✅     | P1  | READ, WRITE, SEND, checked after the role; keys from before S11 kept send rights. S11                                                |
| #54 | Webhook replay         | ✅     | P1  | One delivery or every failed one since a time, as new deliveries with `replayOf`. S11                                                |
| #01 | Command centre         | ✅     | P1  | `CommandPlan`: a plan of API calls, run only after its maker approves. Session only. S12                                             |
| #15 | Move-in assistant      | ✅     | P1  | `POST /api/move-in/preview` and `/run`: leads, suppressions, blocked domains from a CSV. S12                                         |

## Not from the research, already in SupMail

These are already built and tested, and the research did not list them:

- Idempotent API: the same key and body return the first result, 10 parallel calls make one campaign.
- No double sends: job ID = email ID, compare-and-set claim, Redis delivery receipt.
- Restart proof: `kill -9` of API and worker loses no future email.
- Redis Lua send slots: pacing plus sender, campaign, workspace and global hourly caps in one call.
- Leader-elected reconciler (no cron) that rebuilds lost jobs from PostgreSQL.
- Prometheus metrics, Bull Board, `/health` with dependency timings.
- Quick Send: one-off scheduled emails outside campaigns.
