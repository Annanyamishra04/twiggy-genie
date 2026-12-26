# Test report: seeding optimisation (24 December 2026)

Environment: Node 22, local PostgreSQL 16, PostgREST 12.2.3.

| Check | Result |
| --- | --- |
| `npm test` with database | 258/258 passed (17 files) |
| `npm run typecheck` | passed |
| `npm run lint` | 0 errors, 1 existing warning (`_secret`) |
| `npm run build` | passed |
| `npm run db:seed` through a local proxy adding 200 ms round trip | 2.9 s; 120 restaurants, 3,000 dishes; no open transaction left |

**Not tested: hosted Supabase or its Shared Pooler.** The old script was not timed; at 3,120 sequential statements and 200 ms each it would need over 10 minutes.
