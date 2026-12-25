# ADR 0008 — SupMail name and product scope

Status: accepted, 24 Dec 2026.

## Context

The app began as "ReachInbox Scheduler", a scheduling project. It then grew into a full outreach app under a placeholder "ONB" mark. A competitive study (24 Dec 2026) listed about 190 features from other outreach tools. It also suggested paid plans, a Python AI service, NestJS and a vector database.

## Decision

- The product is called **SupMail** (capital S, capital M), with its own mark and wordmark ([brand.md](../product/brand.md)).
- SupMail stays free. Plans, credits, invoices and paywalls are out of scope, whatever the research suggests.
- The stack stays as it is: Express modular monolith, BullMQ workers, PostgreSQL, Redis, Next.js. The server has 1 GB RAM, so we add no Python service, no vector database and no Elasticsearch on the server. AI retrieval uses PostgreSQL full-text search.
- We do not build features that need paid data or break provider rules: contact databases, email reveal, warm-up networks, LinkedIn bots, SMS and calling.
- SupMail competes on transparency and safety: an event timeline for every email, a preflight check before launch, mailboxes that pause themselves, and per-lead local time ([roadmap](../product/roadmap.md)).

## What the rename changes

| Changes to SupMail                                              | Stays as it is, and why                                                                                                                                                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every word and logo the user sees                               | Database names, database users, Docker volumes: renaming them would orphan live data                                                                                                                    |
| Package names `@reachinbox/*` → `@supmail/*`                    | Login token issuer and audience: changing them would sign every user out                                                                                                                                |
| Log service names, Prometheus prefix `reachinbox_` → `supmail_` | The `system@reachinbox.invalid` row from an applied migration                                                                                                                                           |
| Message-ID domain and `X-SupMail-*` headers on new emails       | The old `@reachinbox.local` IDs and `X-ReachInbox-*` headers are still recognised, so replies to old emails still find their thread. New Message-IDs now use the sender's own domain (`<sm-id@domain>`) |
| Demo sender name                                                | The repository folder and GitHub repo name                                                                                                                                                              |

## Consequences

- Any saved Prometheus dashboard must switch to the `supmail_` names.
- Every feature from the research has a recorded status and reason in [features.md](../product/features.md), so a skipped feature is a decision, not an oversight.
