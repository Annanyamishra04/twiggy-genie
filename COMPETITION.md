# Competition guide

## Deploy to Vercel
1. Import the GitHub repo (framework: Next.js, default build command).
2. Environment variables:

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | from your Supabase project (set before building) |
| `AI_PROVIDER` | `openrouter` |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | your key and model |
| `REQUIRE_CLIENT_APPROVAL` | `true` for a public demo |
| `EVAL_TOKENS_PER_HOUR` | keep low, e.g. `20` (the token endpoint needs no sign-in) |
| `CHAT_MESSAGES_PER_MINUTE`, `CHAT_MESSAGES_PER_DAY` | `10`, `200` |

`DATABASE_URL` and the test variables are not needed on Vercel.

3. Supabase > Authentication > URL Configuration: set **Site URL** to the Vercel URL. After confirming an email, users sign in manually.
4. Check the `chat_requests` table exists (migration `20261224000600`).
5. Open `/api/health`, then sign up, save the profile with an address, and order once.

## Connect an external assistant (MCP)
Get a token (creates an isolated demo user with a default address, so it is not your web account):

```bash
curl -X POST https://YOUR-APP/api/eval/token -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":600}'
```

In any client that supports remote Streamable HTTP MCP servers, set URL `https://YOUR-APP/mcp` and header `Authorization: Bearer <token>`. Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. With `REQUIRE_CLIENT_APPROVAL=true`, only clients that can ask the user (MCP elicitation) can place orders.

Smoke test (creates demo users and orders): `npm run mcp:smoke -- https://YOUR-APP`

## 20-minute walkthrough
| Minutes | Show | Say |
| --- | --- | --- |
| 0-2 | Landing page | The problem: ordering by conversation, without trusting a model with allergies or money. |
| 2-4 | Account: set veg, a peanut allergy, budget, address | These live in the database and are enforced in code. |
| 4-6 | Discover: filter, open a menu, add a dish | The same commerce service serves the web, the REST API and MCP. |
| 6-10 | Genie: "Under 500 mein dinner suggest karo" | Point at the tool chips: real calls, real rows. |
| 10-12 | Quantity buttons, Review order, Confirm | The model cannot place orders and never sees the confirmation ID. |
| 12-13 | "Don't cancel my order", then "cancel my order" | Cancellation is guarded by code. |
| 13-15 | MCP client or smoke test | An outside assistant gets the same rules. |
| 15-18 | Architecture and security (below) | |
| 18-20 | Evaluation runner, limitations, questions | Be open about what is mock and what is live. |

**Architecture.** Next.js app > one commerce service (`src/commerce`) > Supabase Postgres. The chat agent (`src/agent`) is a loop of at most 8 tool calls over an MCP client; `/mcp` exposes the same MCP server (`src/mcp`). The LLM provider is behind one interface.

**Decisions worth explaining.**
- Rules live in the service, so a prompt injection cannot switch them off.
- Restaurant descriptions are untrusted data and are not sent to the model.
- Confirmation is a single-use, expiring server record; orders above Rs 2,000 need two presses.
- Row level security isolates users; the secret key stays on the server.
- A database function rate-limits chat atomically.

**Demo tips.** `openrouter/free` can pick a different model for each request, so tool use may be uneven; choose one tool-capable model and rehearse with it. Free models have request limits. Restaurant opening hours use the real clock, so rehearse at the time you will present.
