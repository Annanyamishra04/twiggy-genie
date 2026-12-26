# Test report: intent 2 fix (26 December 2026)

| Check | Result | Kind |
| --- | --- | --- |
| `npm test` with a throwaway local database | 282/282 passed (19 files) | model scripted or mocked |
| `npm run typecheck` | passed | |
| `npm run lint` | 0 errors, 1 existing warning | |
| `npm run build` | passed | |
| `eval:local --mode mock` | official 33/40; safety 11/16 with 1 skipped (depends on run time); 0 constraint violations, 0 unintended orders; intent 2 passed | scripted stand-in, not AI |
| Live intent 2 | **not run: no credentials in this environment** | pending |

The scorer and dataset are unchanged. Intent 2 already passed in mock mode before this fix, so the mock result says nothing about the live failure. The new integration test reproduces the live behaviour (a list and "which one?") with a scripted model.

Real sign-up, hosted Supabase, Vercel and the browser UI were not re-tested.
