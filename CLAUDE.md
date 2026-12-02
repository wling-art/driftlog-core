# driftlog-core

Bun workspace: `apps/server` (Elysia API) and `packages/{schema,db,markdown,client}`. The web repo consumes these packages through a git submodule, so **every API change is also a change to the web repo's types**: after committing here, update the submodule in `web/` and run its typecheck.

## Commands

```bash
bun run dev          # API on :3900, docs at /openapi (needs .env or defaults; see .env.example)
bun run typecheck    # bun check (TypeScript 7 compiler, same errors as tsc)
bun run lint         # oxlint, type-aware (oxlint-tsgolint)
bun run format       # bun fmt (reads .oxfmtrc.json); format:check for CI
bun test             # needs Postgres + Redis running; backup test runs real pg_dump
bun run db:generate  # drizzle-kit, after editing packages/db/src/schema.ts
bun run db:migrate
bun run build        # bun build --compile → apps/server/dist/driftlog-server
```

`WORKER=off` starts the API without the BullMQ worker.

Git hooks are lefthook (`lefthook.yml`, installed by `bun install`): pre-commit runs `bun fmt` on staged files (re-staged) and oxlint; pre-push runs `bun run typecheck` and `bun run test` (needs the local Postgres + Redis, `brew services start postgresql@18 redis`). Skip with `--no-verify` or `LEFTHOOK=0`. The whole-tree check is a `script` job because lefthook 2.x silently skips `run` jobs when there are no push files.

**Databases**: real content lives in `driftlog` on the home server (`HuaweiLocal`, Postgres 17 in the `postgresql` container). The old mx-space database `mx_core` on the same server is **read-only for us**: never write to it. Tests (`bun test`) run against the **local empty** `driftlog` database (`postgres://postgres@localhost:5432/driftlog`), never the remote one; `apps/server/.env` points dev at the remote DB, so run tests from the repo root where that `.env` isn't loaded.

**Importing from mx-space** (re-runnable; upserts by source id into `legacy_id`; connection is forced read-only and aborts otherwise):

```bash
cd apps/server
MX_DATABASE_URL=postgres://…/mx_core MX_STATIC_DIR=…/mx-space/static DATABASE_URL=postgres://…/driftlog DATA_DIR=… bun src/cli/import-mx.ts
```

Import the old AI settings (providers, models, languages) once: `MX_DATABASE_URL=… bun src/cli/import-ai.ts`. Translation is an agent (`lib/translate.ts`): the model delivers through a `submit` tool, which rejects translations whose code blocks, links, headings or `:::` lines differ from the source, and the model fixes them. DeepSeek thinking mode rejects `tool_choice: required`, so tool choice stays auto.

Rebuild the Meilisearch index (after restoring a DB or first deploy): `bun src/cli/reindex.ts` (needs `MEILI_URL`, `MEILI_KEY`).

After changing the markdown pipeline, re-render stored entries (keeps `updated_at`; translations only store HTML, so they can't be re-rendered):

```bash
cd apps/server && bun src/cli/rerender.ts   # dry run: which entries would change
bun src/cli/rerender.ts --write
```

The old image host is gone: the import reads `/api/v*/objects/<kind>/<name>` files from `MX_STATIC_DIR` (copy of `/root/mx-space/core/data/mx-space/static` on the home server) into our storage and rewrites URLs. Notes get `slug = nid` so old `/notes/12` links keep working; renamed slugs go into `slug_redirects` (served by `GET /entries/resolve`). The renderer's `mxCompat()` handles mx-space syntax (`::: info`, spaced `|| spoilers ||`) without changing stored bodies.

## Traps (all hit for real)

- **Eden path params**: a path segment whose value is an HTTP method name (`post`, `get`…) is treated as the method. That's why entry detail is `/entries/slug/:slug?type=post`, not `/entries/:type/:slug`. Put such values in the query.
- **Eden query types use the Zod _output_ type**: a query field with `.default()` becomes required on the client. Use `.optional()` and default in the handler (see `listQuery`).
- **`Bun.Archive` writes lazy `Bun.file()` blobs as 0 bytes**. Read files with `.bytes()` before archiving (`lib/backup.ts`, regression test in `test/backup.test.ts`).
- **Compiled binary**: `import "reflect-metadata"` must stay the first line of `src/index.ts` (the passkey plugin's tsyringe needs it and bundling reorders imports).
- **Search highlights** are rendered as HTML by the blog: `lib/search.ts` escapes first, then inserts `<mark>`. Keep it that way.
- **Tests share one process**: modules that read `env` at import time are loaded once; don't rely on setting `process.env` inside a test file.
- Content cache: `cached()` keys include a generation counter; call `invalidate()` after any content write instead of deleting keys.

## Conventions

- Shared validation lives in `packages/schema` and is used by the server, OpenAPI, and both web apps' forms.
- Optional integrations (AI, Resend, Sentry, S3, OAuth; AI is configured in the DB, `ai_settings`, from the admin) turn off silently when their env vars are missing. Keep that behavior.
- First sign-up (email) becomes the owner, the only one. After that email sign-up is blocked: readers sign in with GitHub / Google only (like mx-space), which needs `GITHUB_CLIENT_ID/SECRET` or `GOOGLE_…` in `.env`; `GET /site` lists the configured ones in `oauth`. The admin only lets the owner in (`/admin/*` is owner-only).

## Working rules

- **Reuse before writing.** Before a new helper, parser, formatter, retry or cache: grep `apps/server/src/lib` and `packages/*` for one, then check what the dependencies already provide (`package.json`, then `node_modules/<pkg>` types), then the runtime: Bun (`Bun.file`, `Bun.write`, `Bun.Glob`, `Bun.CryptoHasher`, `Bun.password`, `Bun.$`, `Bun.Archive`, `Bun.SQL`, `RedisClient`, `S3Client`, `Bun.Image`), Web standards (`fetch`, `AbortSignal.timeout`, `crypto.randomUUID`, `structuredClone`, `Promise.withResolvers`) and `Intl.*`. Use `node:` only where Bun has no equivalent (`node:path`, `mkdir`). Say why a library isn't enough before writing your own; a library that fits wins even if it costs a few glue lines.
- **Check a replacement on the real path.** Reading docs or calling a handler directly isn't enough (e.g. `Bun.Glob.scan` throws on a missing directory; `Bun.Archive` writes lazy files as 0 bytes). Test it where it runs.
- **No `any`, no unsafe `as`.** Fix the type instead. Lint enforces `no-explicit-any` and `no-unsafe-type-assertion`; the only exemptions are `packages/markdown/src` (unified's custom node types), `cli/import-*.ts` (untyped legacy rows) and tests (`.oxlintrc.json`). A one-off exception needs an `oxlint-disable-next-line` with the reason. Use `messageOf(e)` (from `@driftlog/schema`, re-exported by `@driftlog/client`) instead of `(e as Error)`; `unwrap` throws an `ApiError` with `status`.
- **Comments**: none by default; write only what the code can't say (contracts, non-obvious reasons, external references), one sentence, in Chinese like the rest of the file. Update or delete a comment the same change makes wrong.
- **Commits**: Simplified Chinese, a single-line title `type(scope): 摘要` (feat / fix / refactor / perf / docs / style / chore; scope is the module, e.g. `server`, `db`, `markdown`). No body: put the explanation in a code comment or the docs. Group changes by topic, not one commit per edit.
- Don't trust a subagent's or a search result's alternative until you've read the source or run it.
- When you change the API, update the submodule in `web/` and run its typecheck (see the top of this file).

## Testing

`bun test` against the local `driftlog` database and Redis, with real Postgres, Redis and `pg_dump`; no mocks for our own database or cache. Keep a test only if it goes red on a real regression in _our_ code: our decisions (permissions, auth flow, orphan scan, rate limit and cache generation, the markdown dialect, schema defaults, the HTML escaping in search highlights) and our contracts (the Umami request, package dependency direction in `architecture.test.ts`). Don't test a third party: asserting that `z.string().min(8)` rejects 7 characters tests Zod. Don't chase coverage numbers.

Tests that need module-level `env` values (`env.ts`, `umami.ts`) run the module in a `Bun.spawn` subprocess with the variables set (see `security.test.ts`, `umami.test.ts`). A test that touches the clock mocks `Date.now` and restores it in `finally`; tests don't print to stdout.

## Toolchain

- `bunfig.toml` sets `linker = "isolated"`: a package only resolves what its own `package.json` declares, so a missing dependency fails typecheck / lint / build instead of working by hoisting. Don't write `../../node_modules/<pkg>` paths in source: use `import.meta.resolve` or `Bun.resolveSync`.
- Type check is `bun check` (reads `tsconfig.json`: strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`), format is `bun fmt`; neither needs a separate devDependency. Lint is oxlint with `typeAware` (needs `oxlint-tsgolint`).
