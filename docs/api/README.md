# API

Contract: [openapi.yaml](openapi.yaml). It is the source of truth. The endpoint table in the [root README](../../README.md#api) is a summary.

## Conventions

- Auth: signed session cookie from a login (`403 EMAIL_NOT_VERIFIED` until a new password account confirms its address, when the server can send account mail), or an API key as `Authorization: Bearer ri_…`. A 401 means the session or key is not valid. A 503 with `AUTH_UNAVAILABLE` means it could not be checked: keep the cookie and try again. Keys work only on campaigns, leads, lead lists, threads, analytics and the blocklist. Every query is scoped to the tenant (user).
- Writes need a same-origin `Origin` or Fetch-Metadata header (CSRF check).
- The `sender` of a quick send must be a connected mailbox, or your own login email: otherwise `422 SENDER_NOT_CONNECTED`.
- `POST /api/emails` is idempotent. Send an `idempotencyKey` in the body (8–128 chars). Same key + same payload → `200`, `replayed: true`. Same key + new payload → `409 IDEMPOTENCY_KEY_REUSED`. New → `202`.
- Lists use cursor pagination (`cursor`).
- Live updates: `GET /api/events` (Server-Sent Events).
- Cross-tenant access returns `404`, not `403`.

## View the contract

Paste `openapi.yaml` into any OpenAPI viewer (for example Swagger Editor).

Rule: change a route → change `openapi.yaml` in the same commit.
