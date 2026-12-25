# Operations guide

## Endpoints

| URL             | Use                                                                                                                                                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/health`       | Readiness. Dependency latencies (PostgreSQL, Redis, search). With `SEARCH_ENABLED=false`, search shows `off` and is not checked. `version` names the running commit and build time (also at the bottom of Settings). |
| `/health/live`  | Liveness. Process only.                                                                                                                                                                                              |
| `/metrics`      | Prometheus. Bearer `METRICS_TOKEN` if set.                                                                                                                                                                           |
| `/admin/queues` | Bull Board. Only emails in `BULL_BOARD_ADMIN_EMAILS`.                                                                                                                                                                |

## Metrics to alert on

- Oldest-job age (queue is stuck or workers are down).
- Queue depth growth.
- Lease reclaims (workers crash mid-send).
- Deferrals (quota pressure, expected near hour boundaries).
- Prevented duplicates (receipt saved a resend; informational).

## Web push

Push is off until the server has a VAPID key pair. Make one once and keep it: a new pair stops every browser that turned push on.

```bash
npx web-push generate-vapid-keys
```

Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`mailto:` or an `https://` page) for the API and the worker, then each person turns push on in Notifications. Browsers need HTTPS (localhost works for testing).

## Scaling

API and workers are stateless. Add replicas:

```bash
docker compose --profile app up -d --build --scale worker=3
```

Pacing and quotas hold across replicas (Redis Lua reservation). Throughput scales with sender count.

## Recovery

| Situation                   | What happens / what to do                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Redis lost jobs             | Leader-elected reconciler re-creates them from PostgreSQL. Automatic.                                                                                                                            |
| Worker died mid-send        | Lease expires (`PROCESSING_LEASE_MS`), email is reclaimed.                                                                                                                                       |
| SMTP down                   | Worker refuses to start if credentials are wrong; sends that clearly did not go out retry with backoff, then `FAILED` after 5. An unknown result fails at once and is not resent.                |
| Failed email                | `POST /api/emails/:id/retry`.                                                                                                                                                                    |
| Search index stale or lost  | `pnpm reindex` (rebuilds from PostgreSQL). Index work missed during a Redis outage is published from the outbox automatically.                                                                   |
| Far-future emails           | Held in PostgreSQL; the reconciler queues them within `ENQUEUE_HORIZON_MS` of their time.                                                                                                        |
| Recipient complaint         | Feedback-loop (ARF) reports that reach a mailbox suppress the address by themselves. `POST /api/suppressions` also works (a provider webhook can call it). Unclaimed emails to it are cancelled. |
| Rotate the encryption key   | New key in `DATA_ENCRYPTION_KEY`, old key in `DATA_ENCRYPTION_KEY_PREVIOUS`, run `pnpm rotate-secrets`.                                                                                          |
| Session must end now        | Logout writes a Redis deny-list entry. A password reset ends every session of that person. Instant.                                                                                              |
| API key leaked              | Delete it in Settings → Integrations. It stops at once. A password reset deletes all keys the account made.                                                                                      |
| No password reset link      | The server has no mail server that really delivers. Set `SYSTEM_SMTP_HOST`, `SYSTEM_SMTP_USER` and `SYSTEM_SMTP_PASSWORD`, then restart the API and worker.                                      |
| New person cannot log in    | With account mail set up, a new password account must open the link sent to it, then log in there with its password. Google sign-in or a password reset also confirms it.                        |
| Outlook account stops       | The Microsoft sign-in expired or was revoked. Connect the account again.                                                                                                                         |
| Gmail account stops         | The Google sign-in expired or was revoked (in Google's testing mode after 7 days). Connect the account again.                                                                                    |
| Research or AI column stuck | Rows stay `PENDING` in PostgreSQL. Restarting the worker queues them again (`tasksRecovered` in the start log). The `tasks` queue is in Bull Board.                                              |
| Google Sheet refresh failed | The list shows the reason. Most often the sheet is not shared as "Anyone with the link can view". Refresh it by hand after fixing.                                                               |
| AI key rejected             | The workspace key was revoked at Google. Add a new one in Settings → Integrations, or remove it to fall back to the server key.                                                                  |
| Mailbox "Paused by SupMail" | It failed `QUARANTINE_FAILURES` sends in a row or had a bounce spike. Read its incident timeline, fix the cause, then Resume. Connecting again does not resume it.                               |

## Shutdown

SIGTERM triggers graceful shutdown with a deadline. In-flight sends finish or are leased back.

Why these behaviors: [architecture overview](../architecture/overview.md).
