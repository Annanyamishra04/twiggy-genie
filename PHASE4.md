# Phase 4: chat ordering agent

## Environment (server only)
AI_PROVIDER=openrouter, OPENROUTER_API_KEY, OPENROUTER_MODEL (must support tool calling), plus the existing Supabase variables.

## Run
    npm ci && npm run db:migrate && npm run db:seed && npm run dev    # then sign in and open /chat
    npm run typecheck && npm run lint && npm test && npm run build
Integration tests also need TEST_DATABASE_URL (Postgres admin URL) and POSTGREST_BIN.

## Safety
The model cannot call place_order. Only the Confirm button does (twice above Rs 2000), through MCP elicitation.
Allergies and diet typed in chat are also read by code and applied server-side.

See README.md (AI chat, Known limitations) and TEST_REPORT.md.
