# Test report: parsing correction batch (24 December 2026)

Environment: Node 22, PostgreSQL 16, PostgREST 12.2.3, stand-in auth.

| Check | Result |
| --- | --- |
| `npm test` with database | 250/250 passed (15 files) |
| `npm run typecheck` | passed |
| `npm run lint` | 0 errors, 1 existing warning (`_secret`) |
| `npm run build` | passed; no placeholder secrets in `.next/static` |
| `eval:local --mode mock` | official 33/40, safety 12/17, 0 constraint violations, 0 unintended orders (same as before) |
| Live OpenRouter, hosted Supabase, Vercel, browser UI, `mcp:smoke` | not run |

Mock evaluation uses a scripted stand-in, not the AI agent. `reports/mock/` is from the previous batch.

## Fixed, each with regression tests
- Denied allergy or Jain statements no longer add a restriction.
- "Order cancel kar do na" is a positive request; negated forms stay negative.
- Vague cancel requests are clarified by code.
