# Phase 3 correction: change report

## 1. Orders above Rs 2,000 (were permanently blocked)
Now placeable. Elicitation-capable clients ask the person twice. Others get a single-use `second_confirmation_id`
and must call again. Both are bound to the user and the preview and expire with it (5 minutes).

## 2. Human confirmation
Finding: yes, a model could call `place_order` straight after `preview_order`. For elicitation-capable clients the
server now requires the client's answer for every order. For other clients this is still possible; see
"Approval and the security boundary" in README.md. `REQUIRE_CLIENT_APPROVAL=true` refuses those clients.

## 3. Evaluation token contract
The official brief is not public, so it could not be compared. Public repositories from other entrants document the
same flat body and `{ "token" }` response this project already used. That is secondary evidence only.
Budget stays optional (some official sample intents have none). Added: common allergen spellings such as `peanuts`,
which several of those examples send and which previously returned 400.

## Files
Added: `supabase/migrations/20261222000500_confirmations.sql`, `tests/integration/approval.test.ts`,
`tests/support/app.ts`, `CHANGES.md`.
Modified: `src/commerce/{orders,store,errors,tokens}.ts`, `src/mcp/{server,schemas}.ts`, `src/app/mcp/route.ts`,
`src/config/env.ts`, `scripts/mcp-smoke.ts`, `tests/integration/mcp.test.ts`, `.env.example`, `README.md`,
`TEST_REPORT.md`.

Unchanged: the eight tool names, `/mcp`, Bearer authentication, dataset, RLS policies and grants, REST routes.
