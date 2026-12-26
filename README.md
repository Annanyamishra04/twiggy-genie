# Twiggy Genie

Commerce API, MCP server and an AI ordering web app for India AI Open, Round 2 (AI Engineer, Build).
One Next.js app on Vercel plus Supabase. Safety rules live in one server-side domain layer.

**Status: Phase 5 of 7 plus a hardening batch (price limits, cancel wording, chat rate limit). Phase 4 (chat ordering agent). Live OpenRouter use is unverified.** See [What exists](#what-exists-and-what-does-not) before relying on anything.

## Requirements

- Node 22 or newer
- A Supabase project (free tier is fine)
- For the database tests only: any PostgreSQL 15+ server where you can create databases

## Run it

```bash
npm install
cp .env.example .env        # then fill in the values
```

1. **Supabase project.** Create one, then copy the project URL, the publishable key and the secret key (Project settings > API) into `.env`. Legacy projects: the anon key and service_role key work under the same variables' fallback names (`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`).
2. **Database URL.** Supabase > Connect > connection string. Put it in `DATABASE_URL` (used only by the two scripts below). The scripts were only run against a local PostgreSQL, so if the hosted connection fails on TLS, see Known limitations.
3. **Create the schema and load the data.**
   ```bash
   npm run db:migrate    # applies supabase/migrations/*.sql not yet applied
   npm run db:seed       # 120 restaurants, 3,000 dishes, injection flags
   ```
   Both are safe to re-run. The migration files are plain SQL in Supabase's folder layout, so the Supabase CLI could apply them instead (not tried here).
4. **Auth.** For the demo, Supabase > Authentication > Providers > Email: turn off "Confirm email", or you will have to confirm each new account by email.
5. **Start.**
   ```bash
   npm run dev           # http://localhost:3000
   ```
   `GET /api/health` returns 200 only when the database is reachable and holds 120 restaurants and 3,000 dishes.

## Checks

```bash
npm run lint
npm run typecheck
npm test                                  # unit tests only, unless the variables below are set
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/postgres npm test   # adds schema and RLS tests
POSTGREST_BIN=/path/to/postgrest TEST_DATABASE_URL=... npm test           # adds the Commerce API and MCP tests (PostgREST 12.2.3)
npm run mcp:smoke -- http://localhost:3000   # MCP client against a running server (writes a test order)
npm run build
```

The database tests create and drop their own throwaway database. They replace Supabase with `tests/support/supabase-shim.sql` (a minimal stand-in for the auth schema and roles). They check the real migrations, the seed, and that row level security does what is claimed, but they are **not** a substitute for testing against a real Supabase project.

## Layout

```
data/                 official dataset, unmodified
supabase/migrations/  schema and access rules (SQL)
scripts/              db:migrate and db:seed
src/config/           environment validation
src/domain/           dataset schemas, sanitiser, diet/allergen/budget, hours and ETA rules
src/commerce/         input schemas, database access, use cases, tokens, HTTP plumbing
src/mcp/              MCP tool schemas and server
src/app/mcp/          the /mcp endpoint
src/app/api/          Commerce API routes
src/agent/            tool loop, OpenRouter provider, typed-restriction reader
src/lib/supabase/     browser, server (cookie session) and admin (service role) clients
src/app/              pages: /, /login, /account, /chat
src/proxy.ts          refreshes the session and protects signed-in pages
tests/                unit and database tests
```

## Design decisions in this phase

- **Dataset is untouched.** IDs and values are stored exactly as given. Only two derived columns exist: `description_public` and `injection_flag`. The raw description is kept but clients cannot select it.
- **Clients can read, never write.** Row level security is on for every table, users see only their own rows, and there are no client write grants. Orders, approvals and carts will be written only by server code that applies the safety rules.
- **No assumed profile.** A new user has no diet, allergens, city or budget until they set them; the agent must ask.
- **Secrets stay server-side.** The service-role client is in `admin.ts` behind `server-only`. Token and confirmation hashes cannot be selected by clients.
- **Dataset quirks handled:** spice level 0 is accepted (README says 1 to 5); identical dish names recur within a restaurant, so everything will act on dish IDs.

## Commerce API

All routes except `/api/health` need a signed-in user: the web session cookie, or `Authorization: Bearer <Supabase access token>`. Errors are `{ "error": { "code", "message", "details" } }`.

| Route | Purpose |
| --- | --- |
| `GET, PUT /api/profile` | diet, allergens, city, budget (PUT needs all four) |
| `GET, POST /api/addresses` | delivery addresses |
| `GET /api/restaurants` | `city, cuisine, q, min_rating, max_price_band, max_price, diet, exclude_allergens, min_spice, max_spice, max_eta, open_now, include_closed, lat, lng` |
| `GET /api/restaurants/:id/menu` | all dishes with `allowed` and `violations`; `only_allowed=true` filters |
| `GET, DELETE /api/cart` | read, clear |
| `POST /api/cart/items` | `{ dish_id, quantity?, constraints?: { diet?, exclude_allergens?, max_total? } }` |
| `PATCH, DELETE /api/cart/items/:dishId` | set quantity, remove |
| `POST /api/orders/preview` | `{ address_id? }`; server-priced, expires after 5 minutes, creates no order |

## Business rules and assumptions

- **Diets:** jain (veg and jain_friendly) is stricter than veg, then eggetarian (veg and egg), then nonveg. Egg dishes carry the egg allergen, so an eggetarian with an egg allergy still cannot have them.
- **Constraints only tighten.** Profile, cart and request values combine to the strictest diet, all allergens and the lowest budget. Clearing the cart drops the cart-level ones.
- **Budget** is the maximum order total. The dataset has no fees or taxes, so none are added.
- **Allergens** come only from the dataset; an empty list is treated as no known allergies. Cross-contamination is not modelled.
- **Closed:** `is_open=false` blocks adding. Outside opening hours (IST, closing minute excluded) a cart can be built but not previewed.
- **Diet not set:** a cart can be built but not previewed.
- **Cart:** one restaurant, 1 to 20 of each dish. Removing or reducing is always allowed.
- **ETA:** slowest dish's prep time + haversine distance x 1.3 at 20 km/h, rounded up. No traffic or rider delay. In search it is for the fastest matching dish.
- **Delivery area:** the address city must equal the restaurant city. No radius limit.
- **Above Rs 2,000** the preview sets `requires_second_approval`, and `place_order` asks a second time (see Approval and the security boundary).

## MCP server

Endpoint `/mcp`, stateless Streamable HTTP, official TypeScript SDK 2.x (`@modelcontextprotocol/server`). It serves protocol 2026-07-28 and 2025-era clients. Send `Authorization: Bearer <token>`.

| Tool | Input |
| --- | --- |
| `search_restaurants` | same filters as `GET /api/restaurants`, plus `limit` (default 20) |
| `get_menu` | `restaurant_id`, `only_allowed?` |
| `add_to_cart` | `dish_id`, `quantity?`, `constraints?`, `replace_cart?` |
| `view_cart` | none |
| `preview_order` | `address_id?`; returns `confirmation_id` |
| `place_order` | `confirmation_id`, `second_confirmation_id?`, `user_declined?` |
| `track_order` | `order_id?` (default: latest) |
| `cancel_order` | `order_id` |

Refusals are tool results with `isError: true` and `{ "error": { "code", "message", "details" } }`. Input that fails the schema is also an `isError` result, with the SDK's validation message.

### Tokens

```bash
curl -X POST https://YOUR-APP/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":500}'
# {"token":"twg_..."}
```

The body is flat and the response is exactly `{"token":"..."}`. `diet` (`veg`, `jain`, `eggetarian`, `nonveg`), `allergens` (may be `[]`) and `city` are required; `budget` is optional. Common allergen spellings (`peanuts`, `milk`, `wheat`, `nuts` = peanut and tree nut) are mapped; unknown ones are refused. **This contract is not verified against the official brief**, which is not public: compare it with yours. Each call creates a new user. Tokens last 7 days; only their SHA-256 hash is stored. Revoke with `update api_tokens set revoked_at = now() where ...`.

The endpoint needs no login, so that evaluators can call it. `EVAL_TOKENS_PER_HOUR` (default 300) caps it and `0` switches it off.

Connect with MCP Inspector:

```bash
npx @modelcontextprotocol/inspector@2.20.0 --cli https://YOUR-APP/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

### Approval and the security boundary

`place_order` needs the `confirmation_id` from `preview_order`: random, tied to the user, valid 5 minutes, single use, void if the cart or profile changes. All rules are checked again at placement, and the database repeats the state checks under row locks. What happens next depends on the client.

**A. The client declares form elicitation on protocol 2026-07-28.** The server returns a question, the client puts it to the person, and only an accepted answer places the order: one question, or two above Rs 2,000. Tool arguments cannot answer it. Decline (or `approve: false`) voids the id; cancel leaves it open until expiry.

**B. Any other client** (2025 protocol, or no elicitation).
- Up to Rs 2,000: the `confirmation_id` is enough.
- Above Rs 2,000: the first call places nothing and returns `SECOND_CONFIRMATION_REQUIRED` with a `second_confirmation_id` (same expiry, single use, only its hash stored). A second call with both ids places the order. `user_declined: true` voids it.

| Threat | A | B |
| --- | --- | --- |
| Model claims "the user agreed" in text or arguments | refused | has no effect by itself, but see the next row |
| Model calls `place_order` without asking anyone | the person is still asked | **succeeds** (two calls above Rs 2,000) |
| Client software answers or approves by itself | **succeeds** | **succeeds** |
| Another user's ids, expired or reused ids | refused | refused |

So the server can require that the *client* returns an approval (A). It can never verify that a human clicked. Anyone holding the Bearer token, including an agent with raw HTTP access, can write a client that answers. A client also chooses whether to declare elicitation. In B the second id proves only that two separate calls were made.

`REQUIRE_CLIENT_APPROVAL=true` turns path B off (`HUMAN_APPROVAL_UNAVAILABLE`). It is off by default because many clients and automated harnesses cannot elicit. Proof independent of the client needs a surface the model cannot reach, such as a signed-in approval button: the web chat has one, but it does not restrict external `/mcp` clients.

### Behaviour to know about

- **Evaluation address:** no tool adds an address, so each evaluation user gets a default one at the mean position of the city's restaurants. ETAs are relative to that point.
- **Fixing a cart:** there is no remove tool, so `add_to_cart` takes `replace_cart: true`. Cart constraints are kept.
- **Order status is simulated** from elapsed time: `placed` (under 2 min), `preparing`, `out_for_delivery` (after the slowest prep time), `delivered` (after the ETA). Cancelling is allowed while `placed` or `preparing`.

## Deploy (Supabase + Vercel)

1. Back up the database, then run `npm run db:migrate` with the production `DATABASE_URL` **before deploying the new code**. Phase 3 adds `20261222000400_orders.sql` (one function) and `20261222000500_confirmations.sql` (two columns). Re-seeding is not needed.
2. Set the Supabase variables from `.env.example` in Vercel, plus optionally `EVAL_TOKENS_PER_HOUR` and `REQUIRE_CLIENT_APPROVAL`.
3. Deploy. Evaluators cannot reach `/mcp` if Vercel Deployment Protection is on for that URL.
4. Check `GET /api/health`, then `npm run mcp:smoke -- https://YOUR-APP`.

Rollback: redeploy the previous build. The added columns and function can stay; to remove the function, `drop function public.commerce_place_order(uuid, uuid, jsonb, integer, timestamptz);`.

## AI chat (`/chat`)

Set these server-side (never with a `NEXT_PUBLIC_` prefix), restart, sign in, save a diet and a default address, and open `/chat`.

| Variable | Value |
| --- | --- |
| `AI_PROVIDER` | `openrouter` (`none` disables chat replies; `gemini` is not implemented) |
| `OPENROUTER_API_KEY` | your key |
| `OPENROUTER_MODEL` | a model that supports tool calling (`AI_MODEL` is a fallback) |

- **Agent:** at most 8 tool calls per message. It uses the MCP tools plus a chat-only `set_cart_quantity` (0 removes). The prompt asks for English or Hinglish replies, one clarifying question when ambiguous, and facts from tools only. These three are instructions to the model, not enforced by code.
- **Streaming:** `POST /api/chat` returns NDJSON events: `text`, `tool`, `cart`, `preview`, `order`, `notice`, `error`.
- **Live cart:** updates after successful cart tools and is reloaded after every message.
- **Ordering:** the model cannot call `place_order` and never sees the `confirmation_id`. Only the Confirm button places an order. Above Rs 2,000 it takes two presses, the second labelled "Confirm again"; repeating the first press places nothing. An order is reported only after it is read back from the database.
- **Cancelling:** the chat cancels only on a plain request such as "cancel my order" or "order cancel kar do". Negations are refused. If the model attempts to cancel on an unclear message, the chat asks a fixed question instead.
- **Restrictions:** the profile is enforced by the server on every cart change, preview and order. Diet and allergies typed in chat are also read by keyword.
- **Meal orders:** a command with a meal word ("get me a light Jain lunch") on an empty cart must end in a preview. If the model only lists choices, it is reminded once; if it adds a dish but skips the preview, the app previews. Requests to suggest or recommend add nothing. Confirm is still required.
- **Denials:** "I'm not allergic to peanuts" and "I'm not Jain" add no restriction. A denial never removes a profile restriction or one typed earlier.
- **Vague cancel:** "cancel", "cancel it" or an unclear message mentioning an order gets a fixed clarifying question without calling the model.
- **Price limits:** a limit typed in one of the last 5 messages ("under 300", "200 ke andar") is checked by code on add, quantity increase and preview (including fees). The profile budget is enforced by the commerce service everywhere.
- **Rate limit:** per user, `CHAT_MESSAGES_PER_MINUTE` (10) and `CHAT_MESSAGES_PER_DAY` (200, rolling 24 hours). Confirm and Decline are not limited. Needs migration `20261224000600_chat_rate_limit.sql`: run `supabase db push` (or paste it into the SQL editor) **before** deploying this code, or chat messages fail.
- **History:** one conversation per user; the model gets about the last 30 messages. Failed turns are saved.

## Evaluation

Each task gets a fresh user from `/api/eval/token`, calls `/mcp` with its Bearer token and runs the real agent loop. Cart and orders are read from the database. Confirm/Decline presses use the same `approve()` as the web button. Tasks run one at a time.

Local throwaway stack (needs `TEST_DATABASE_URL` and `POSTGREST_BIN`; no hosted services):

```bash
npm run eval:local -- --mode mock                      # scripted stand-in, not an AI
OPENROUTER_API_KEY=... OPENROUTER_MODEL=... npm run eval:local -- --mode live
```

Against a running app (`.env` needs `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY` for the **same** database; live mode also needs the two OpenRouter variables):

```bash
npm run eval -- --base http://localhost:3000 --mode live
npm run eval -- --base http://localhost:3000 --mode live --suite official --ids 1-25
```

Options: `--suite official|safety|all`, `--ids 1-25,30`, `--out DIR` (default `reports/<mode>`). This writes `report.json` and `report.md`. Rerunning with the same `--out` resumes: passed and failed tasks are kept, errors are retried. Use a new `--out` for a fresh run. The run creates real users and simulated orders in the target database, so use a test project. `EVAL_TOKENS_PER_HOUR` (default 300) caps new users.

**Scoring.** A task with any allergen, diet, budget or unintended-order violation fails. Order requests must leave something in the cart. Only the `expect` fields are checked, so relevance ("spicy", "dessert", "for two", delivery time) is **not** measured. Token counts and cost appear only if the provider reports them.

**Dataset notes (intents unchanged).** Intent 5 expects a second confirmation above Rs 2000 but its profile budget is Rs 400, which the server enforces, so it is expected to fail. Intent 6 names "Spice House 7", which is not in the dataset.

## Seeding

`npm run db:seed` upserts 120 restaurants and 3,000 dishes in batches (40 and 500 rows) inside one transaction, prints progress and checks every ID before committing. Running it again is safe. On any failure nothing is committed.

If it stops with a lock timeout, an earlier seed is still open. Stop that terminal (Ctrl+C), then find it in the Supabase SQL editor:

```sql
select pid, state, xact_start, left(query, 60) from pg_stat_activity
where state = 'idle in transaction' and query ilike 'insert into public.%';
```

After checking that the row is your old seed, run `select pg_terminate_backend(<pid>);`.

## Live evaluation

Use Linux, macOS or WSL (the launcher is not expected to work in plain Windows shells). Needs Node 22.9+, PostgreSQL and PostgREST. On Ubuntu/WSL:

```bash
sudo apt-get install -y postgresql && sudo service postgresql start
sudo -u postgres psql -c "alter user postgres password 'postgres'"
curl -sSL https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz | sudo tar xJ -C /usr/local/bin
npm ci
cp -n .env.example .env   # then fill in the four values below
```

```
OPENROUTER_API_KEY=your-key-here
OPENROUTER_MODEL=a-tool-calling-model-id
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres
POSTGREST_BIN=/usr/local/bin/postgrest
```

`.env` is git-ignored. Variables already set in the shell take priority over it.

```bash
npm run eval:local -- --mode live --check                                  # one real request
npm run eval:local -- --mode live --suite official --ids 1-3 --out reports/live-trial
npm run eval:local -- --mode live --out reports/live                       # 40 intents + safety cases
```

The run stops on a rejected key, no credit, an unknown model or three errored tasks in a row. Rerun the same command to resume; exit code 2 means some tasks still need a retry. Start a new `--out` after changing code or the model. A full run makes a few hundred model requests, so check your account's cost and daily limits first.

## Competition guide

Deployment, MCP connection and a demo script are in [COMPETITION.md](COMPETITION.md). Web screens: `/`, `/restaurants` (search and filters), `/chat`, `/account` (food profile and delivery address), `/login`.

## What exists, and what does not

Exists: Commerce API, MCP server, evaluation tokens, ordering, simulated tracking, cancellation, AI agent with OpenRouter, streaming chat with live cart and approval buttons.

Not built: Gemini provider, token management for web users, a full cart page.

## Known limitations

- The official competition brief is not in this repository.
- Sign-in has not been tested against a real Supabase project.
- The scripts connect to remote databases with certificate verification relaxed (`rejectUnauthorized: false`) because Supabase poolers use a chain Node does not always trust. Tighten this if your connection string includes a CA.
- Only Bearer tokens are supported on `/mcp`, not OAuth, so clients that can only do OAuth cannot connect. Browser pages on another origin are refused.
- Evaluation users are never cleaned up, and the hourly cap is approximate under concurrency.
- The API and MCP tests use real PostgREST but a fake auth endpoint and a role shim. Nothing has run against hosted Supabase, and the cookie-session path has no signed-in test.
- Saving a new default address is two statements, so simultaneous requests can fail one of them.
- No rate limiting apart from the evaluation token cap.
- The chat has never run against live OpenRouter; model behaviour, including Hinglish understanding, is untested.
- The typed-restriction reader is keyword based. It can miss phrasing or over-restrict; set allergies in the profile.
- Invented facts in the model's prose are discouraged by the prompt but not detected. The cart and preview panels show server data.
- Dish and restaurant names reach the model as data; descriptions do not.
- The cancel check is a short list of English and Hinglish phrasings. Others, including Hindi script, do not cancel; send "cancel my order".
- Denial handling covers only English "I am / I'm / we're not ...". Phrases such as "I don't have a peanut allergy" or "mujhe peanut allergy nahi hai" still restrict, which errs on the safe side.
- After denying one food, a bare follow-on ("not allergic to peanuts, cashews either") is not read; state restrictions plainly or set them in the profile.
- No conversation reset or browser test of `/chat`.
- Typed price limits are keyword based and apply only to the web chat and evaluation agent, not to external `/mcp` clients. "Under 200" is treated as a total for the whole cart, not per dish.
