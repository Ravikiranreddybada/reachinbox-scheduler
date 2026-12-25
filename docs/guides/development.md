# Development guide

## Setup

Needs Node.js 20+, pnpm, Docker.

```bash
cp .env.example .env
docker compose up -d        # PostgreSQL, Redis, Elasticsearch (ports: POSTGRES_PORT, REDIS_PORT in .env)
pnpm install
pnpm db:generate && pnpm db:migrate
pnpm dev                    # API :4000, web :3000
pnpm worker                 # separate terminal
```

Variables: [root README → Configuration](../../README.md#configuration).

## Commands

| Command                 | Does                                                                                                                                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`             | Unit tests. No infra needed.                                                                                                                                                                                                                        |
| `pnpm test:integration` | Real PostgreSQL + Redis. Fresh schema, Redis DB 15. If Postgres or Redis use other ports, set `TEST_DATABASE_URL` and `TEST_REDIS_URL`, or vitest stops with "No test files found".                                                                 |
| `pnpm test:e2e`         | Browser test: log in, publish a campaign, see it sent. Builds the web app for `localhost`, needs ports 3000 and 4000 free, and uses the same test PostgreSQL (schema `e2e`) and Redis as above. First run: `pnpm exec playwright install chromium`. |
| `pnpm typecheck`        | Strict type-check: API (src and tests) and web.                                                                                                                                                                                                     |
| `pnpm lint`             | ESLint.                                                                                                                                                                                                                                             |
| `pnpm format:check`     | Prettier.                                                                                                                                                                                                                                           |
| `pnpm verify`           | format + lint + unit + typecheck + build. Run before a PR.                                                                                                                                                                                          |
| `pnpm loadtest`         | Throughput and invariants.                                                                                                                                                                                                                          |

## Where code goes

See [apps/api/src/README.md](../../apps/api/src/README.md). Short form: pure rules in `domain/`, Redis/SMTP/search in `services/`, HTTP in `routes/` + `http/`.

## Add an endpoint

1. Route in `apps/api/src/routes/`. Wrap handlers with `asyncHandler`. Filter by tenant.
2. Update [openapi.yaml](../api/openapi.yaml).
3. Add an `*.int.test.ts` case.

## Change the schema

1. Edit `apps/api/prisma/schema.prisma`.
2. `pnpm --filter @supmail/api prisma:migrate:dev` (creates a migration).
3. Commit the migration. Never edit an applied one.

## Test conventions

- `*.test.ts` = unit. `*.int.test.ts` = integration.
- A concurrency claim needs an integration test that races real callers.

## Commits

Small, one topic. Run `pnpm verify` first.
