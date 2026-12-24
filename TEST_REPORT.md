# Test report: Phase 6, live benchmark readiness (24 December 2026)

Environment: Node 22, PostgreSQL 16, PostgREST 12.2.3, stand-in auth.

| Check | Result |
| --- | --- |
| `npm test` with database | 253/253 passed (15 files) |
| `npm run typecheck` | passed |
| `npm run lint` | 0 errors, 1 existing warning (`_secret`) |
| `npm run build` | passed; no placeholder secrets in `.next/static` |
| `eval:local --mode live`, intents 1-3, with `openrouter.ai` **faked** | pipeline completed; tokens recorded |
| `eval:local --mode live` without a key | stops with "Set OPENROUTER_API_KEY." |

**Live testing is pending.** No real OpenRouter request has been made, so there are no live benchmark results. The faked run proves wiring only, and its output is not included.

Not run: hosted Supabase, Vercel, browser UI, `mcp:smoke`, Windows.

`reports/mock/` is from an earlier batch and is from the scripted stand-in.
