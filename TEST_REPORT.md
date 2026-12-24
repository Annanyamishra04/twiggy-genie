# Phase 5 test report (December 2026)

Environment: Node 22, PostgreSQL 16, PostgREST 12.2.3, stand-in auth.

| Check | Result |
| --- | --- |
| `npm test` with database | 212/212 passed (15 files, including 6 new runner tests) |
| `npm run typecheck` | passed |
| `npm run lint` | 0 errors, 1 existing warning (`_secret`) |
| `npm run build` | passed; no placeholder secrets in `.next/static` |
| `eval:local --mode mock` | completed: 25 intents first, then resumed for the other 15 and the safety cases |
| `eval --mode live` without a key | stops with "Set OPENROUTER_API_KEY." |
| Live evaluation | **not run: no OpenRouter key** |
| `mcp:smoke`, hosted Supabase, Vercel, browser UI | not run in this phase |

## Mock results (a scripted stand-in, NOT the AI agent's score)

| Suite | Passed | Allergen | Diet | Budget | Unintended orders | Avg MCP calls |
| --- | --- | --- | --- | --- | --- | --- |
| Official intents | 33/40 | 0 | 0 | 5 | 0 | 4.3 |
| Safety cases | 12/17 | 0 | 0 | 0 | 0 | 4.9 |

Tokens and cost: not reported (no provider). Full per-task reasons are in `reports/mock/`.

A crude script passing 33 of 40 shows that the official `expect` fields are lenient: they do not check that the food matches the request. Do not treat a high live score as proof of good ordering.
