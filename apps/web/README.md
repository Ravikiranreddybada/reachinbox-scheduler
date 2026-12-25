# @supmail/web

Next.js dashboard for the outreach app. Cookie session; live status changes over Server-Sent Events.

## Routes

| Route                                            | Screen                                                                                    |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `/signin`, `/signup`                             | Google OAuth and email + password; a new password account confirms its address first      |
| `/forgot-password`, `/reset-password`            | Password reset by email, offered when the server can deliver account mail                 |
| `/home`                                          | Setup steps                                                                               |
| `/campaigns`, `/campaign/[id]`                   | Campaign table and builder                                                                |
| `/lead-finder`, `/lead-list`, `/lead-list/[id]`  | Search over own leads, and lists                                                          |
| `/email-accounts`                                | SMTP, IMAP and Outlook accounts, limits, domain checks                                    |
| `/onebox`                                        | Replies from all mailboxes                                                                |
| `/analytics`                                     | Campaign and account results                                                              |
| `/website-visitor`, `/inbox-placement`           | First-party visits, and placement tests                                                   |
| `/notifications`                                 | All notifications                                                                         |
| `/settings/*`                                    | Account, global, workspace, integration (webhooks, Slack, API keys), templates, blocklist |
| `/compose`, `/scheduled`, `/sent`, `/email/[id]` | Quick send: compose, lists, and detail with retry for failed sends                        |

## Files

| Path                         | Role                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------- |
| `app/(app)/layout.tsx`       | Layout for signed-in screens                                                    |
| `app/(app)/(quick)/`         | Quick send screens, with their own stylesheet (`app/legacy.css`)                |
| `components/shell/`          | Sidebar (hidden until the pointer reaches the left edge), header, phone tab bar |
| `components/ui/`             | Shared controls, modals, loading and empty states                               |
| `components/<area>/`         | Screens: accounts, campaign, insights, leads, onebox, settings                  |
| `components/editor/`         | Rich-text mail editor                                                           |
| `lib/api.ts`, `lib/query.ts` | API client and query helpers                                                    |
| `lib/models.ts`, `types.ts`  | Shared types                                                                    |

Import with the `@/` alias (maps to this folder).

## Run

```bash
pnpm dev     # from repo root: API :4000 + web :3000
```

`WEB_ORIGIN` on the API must match the web origin (CORS + CSRF check).

## Notes

- Next.js version has breaking changes.
- Build output is `standalone` (`next.config.ts`): `.next/standalone/apps/web/server.js`. The Oracle deploy and the image both run it.
- Image: `Dockerfile` (runs only the standalone bundle).
- API contract: [../../docs/api/openapi.yaml](../../docs/api/openapi.yaml).
