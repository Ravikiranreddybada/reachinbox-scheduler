# Automation guide

SupMail works with n8n, Zapier, Make, Pabbly Connect and Activepieces in two directions:

- **SupMail → your tool**: a signed **webhook** tells the tool that something happened (a reply came in, a lead is interested).
- **Your tool → SupMail**: the tool calls the **REST API** with an **API key** (add a lead, tag a conversation, pause a campaign).

AI agents use the same API through the **MCP server**.

## 1. Make an API key

A password reset deletes every key the account made, so make new keys after one.

Settings › Integrations › API Keys. Give the key a name and choose what it may do:

| Scope                    | Can                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------- |
| **Read only**            | `GET` requests only.                                                                          |
| **Read and write**       | Change leads, lists, conversations, deals, the blocklist and draft campaigns. Sends no email. |
| **Read, write and send** | Also launch and resume campaigns, add or move leads into campaigns, and send replies.         |

A key never has more rights than the person who made it: a viewer's key can only read, whatever its scope. It stops working when that person leaves the workspace. Copy the key when it is shown; SupMail keeps only its hash.

Send it on every request:

```http
Authorization: Bearer ri_…
```

Keys reach `/api/campaigns`, `/api/leads`, `/api/lead-lists`, `/api/threads`, `/api/analytics`, `/api/blocklist`, `/api/knowledge`, `/api/reply-drafts` and `/api/deals`. The full list of routes is in [`docs/api/openapi.yaml`](../api/openapi.yaml). A reply needs an `idempotencyKey` in its body: send the same one again and nothing is sent twice.

## 2. Add a webhook

Settings › Integrations › Webhooks › Add Webhook. Paste the URL your tool gives you and choose the events:

`email.sent`, `email.opened`, `email.clicked`, `email.bounced`, `reply.received`, `lead.interested`, `lead.unsubscribed`, `campaign.completed`, `campaign.paused`, `sender.quarantined`.

Each call is a `POST` with JSON:

```json
{
  "id": "delivery id, the same on every retry of this delivery",
  "event": "reply.received",
  "createdAt": "2026-12-25T10:00:00.000Z",
  "data": { "threadId": "…", "campaignId": "…", "from": "dana@acme.example", "tag": "Interested" }
}
```

and two headers:

- `X-Webhook-Event`: the event name.
- `X-Webhook-Signature`: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the webhook secret>`.

Check the signature and that `t` is recent before you trust a call. Answer with any 2xx. SupMail retries a failed call up to 6 times with growing gaps; an answer of `410 Gone` stops the retries. The delivery log (⋯ › Last deliveries) shows each call and its answer. **Replay** sends one delivery again, and **Replay Failed (24 h)** sends every failed delivery of the last day again. A replay is a new delivery with its own `id` and a `replayOf` field that names the original, so your tool can skip what it already handled. If SupMail still has tries left for a delivery, the replay does the next try at once and makes no second delivery, so one event does not arrive twice.

## 3. Tool by tool

The URL to paste and the step to call SupMail back are the only things that change.

| Tool             | Receive SupMail events                             | Call SupMail                                                       |
| ---------------- | -------------------------------------------------- | ------------------------------------------------------------------ |
| **n8n**          | Webhook node, method POST. Use its production URL. | HTTP Request node, header `Authorization: Bearer ri_…`.            |
| **Zapier**       | Trigger "Webhooks by Zapier" › Catch Hook.         | Action "Webhooks by Zapier" › Custom Request with the same header. |
| **Make**         | Module Webhooks › Custom webhook.                  | Module HTTP › Make a request, header `Authorization`.              |
| **Pabbly**       | Trigger Webhook; copy the webhook URL.             | Action API by Pabbly, with the header as a custom header.          |
| **Activepieces** | Trigger Webhook › Catch Webhook.                   | Action HTTP › Send HTTP request, with the header.                  |

Example flows:

- **Interested reply to a sheet or CRM**: event `lead.interested` › add a row with `data.from` and `data.tag`.
- **Tag from outside**: your tool › `PATCH /api/threads/{threadId}` with `{"tag": "Meeting Booked"}`. A tag with a pipeline stage opens or moves the deal.
- **New signup becomes a lead**: form tool › `POST /api/leads` with `{"email": "…", "firstName": "…", "listId": "…"}`.
- **Pause when a mailbox is quarantined**: event `sender.quarantined` › `POST /api/campaigns/bulk` with `{"action": "pause", "ids": […]}`.

To check the signature in a Code step (JavaScript):

```js
const crypto = require('crypto');
const [t, v1] = signature.split(',').map((part) => part.split('=')[1]);
const expected = crypto.createHmac('sha256', SECRET).update(`${t}.${rawBody}`).digest('hex');
const valid = crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected));
const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
```

## 4. HubSpot

Settings › Integrations › HubSpot uses your own HubSpot **private app** (Settings › Integrations › Private apps in HubSpot), with the scopes `crm.objects.contacts.read` and `crm.objects.contacts.write`. Paste its access token; SupMail checks it with HubSpot and stores it encrypted. Admins and owners can connect, change and sync.

With **Automatic** on, a conversation that gets an interested tag sends its lead to HubSpot as a contact, matched by email (email, first and last name, company, job title, phone, website). **Sync Now** sends every lead of an interested conversation. Each lead is a row that waits in PostgreSQL until HubSpot accepts it, so a restart loses nothing. HubSpot errors that a retry will not fix (bad token, bad data) show on the card.

## 5. MCP server for AI agents

SupMail speaks the Model Context Protocol at `POST <API URL>/mcp` (streamable HTTP, no session). An MCP client connects with an API key:

```json
{
  "mcpServers": {
    "supmail": {
      "type": "http",
      "url": "https://api.your-host.example/mcp",
      "headers": { "Authorization": "Bearer ri_…" }
    }
  }
}
```

The tools (`list_campaigns`, `get_campaign`, `campaign_preflight`, `create_campaign`, `pause_campaign`, `resume_campaign`, `launch_campaign`, `add_leads_to_campaign`, `list_leads`, `create_lead`, `list_lead_lists`, `list_threads`, `get_thread`, `tag_thread`, `reply_to_thread`, `list_reply_drafts`, `approve_reply_draft`, `reject_reply_draft`, `get_analytics`, `list_deals`, `update_deal`, `search_knowledge`, `block_entries`) are each one API call made with the same key. So the key's scope and its maker's role decide what an agent can do, and every change is in the audit log as made by a key. Give an agent a read only key to look, a read and write key to organise, and a send key only when it may send. `reply_to_thread` uses the same idempotency key for the same text in the same conversation, so a retried call sends once.
