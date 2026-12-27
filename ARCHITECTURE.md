# Twiggy Genie — System Architecture

## 1. Overview

Twiggy Genie is a conversational food-ordering demonstration built with Next.js, TypeScript, Supabase, OpenRouter, and the Model Context Protocol (MCP).

It exposes the same core restaurant-discovery and commerce capabilities through two interfaces:

1. The Twiggy Genie web application, where a user interacts with the Genie chat and the restaurant-discovery experience.
2. An MCP endpoint, through which a compatible external AI client can call Twiggy Genie's tools.

Both interfaces use the application's server-side commerce and domain logic. The supplied competition catalogue contains 120 restaurants and 3,000 dishes across Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, and Pune.

This is a competition demonstration. It does not connect to real restaurant point-of-sale systems, process payments, or dispatch delivery partners.

## 2. High-level architecture

```text
                         End user
                            |
                 +----------+----------+
                 |                     |
          Twiggy Genie web       External AI client
                 |                     |
          Next.js App Router       MCP client
                 |                     |
          Web/API routes          /mcp endpoint
                 |                     |
                 +----------+----------+
                            |
                 Shared application logic
                            |
             +--------------+--------------+
             |                             |
       AI agent / orchestration       Commerce services
             |                             |
       OpenRouter model               Domain validation
             |                             |
       Tool selection and              Cart and order
       tool-call loop                  operations
             |                             |
             +--------------+--------------+
                            |
                     Supabase client
                            |
                 Supabase PostgreSQL
                 Auth, tables, and RLS
```

The AI model helps interpret natural-language requests and choose tools. The server-side application remains responsible for validating catalogue data, user restrictions, cart operations, and order-confirmation requirements.

## 3. Main layers

### 3.1 Presentation layer

The Next.js App Router provides the user-facing pages:

- `/` — landing page
- `/login` — sign-up and sign-in
- `/account` — food profile and delivery-address setup
- `/restaurants` — restaurant discovery, city/cuisine filtering, and menu browsing
- `/chat` — conversational ordering interface

The interface is designed for desktop and mobile use. Visible UI copy is in English; the assistant can interpret English and Hinglish requests.

### 3.2 HTTP/API layer

Next.js route handlers expose application capabilities to the web client and other application components. The implemented routes include:

- `/api/catalogue` — restaurant catalogue discovery
- `/api/restaurants` and `/api/restaurants/[id]/menu` — restaurant and menu retrieval
- `/api/chat` — conversational agent interaction
- `/api/cart` and `/api/cart/items` — cart operations
- `/api/orders/preview` — order preview
- `/api/profile` and `/api/addresses` — user profile and address operations
- `/api/health` — health check
- `/api/eval/token` — evaluation-token issuance, subject to its configured limits

The route handlers validate inputs and call server-side application services rather than trusting values supplied by the browser or AI model.

### 3.3 AI agent and model provider

The agent orchestration is implemented under `src/agent/`. It uses OpenRouter as the configured model gateway. The model interprets the user's request and can select from the application's available tools.

A typical action-oriented request follows this sequence:

1. Interpret the request and relevant profile preferences.
2. Search restaurants and retrieve menu data.
3. Select a suitable catalogue item when the user has asked the assistant to make a choice.
4. Request the cart operation through the application's tools.
5. Request an order preview.
6. Present the preview and ask the user for explicit confirmation.

A recommendation-only request should provide suggestions without silently changing the cart. A preview is not the same as placing an order.

The configured free model may be rate-limited or temporarily unavailable. The application should report provider unavailability without bypassing business rules or making an unapproved order.

### 3.4 Commerce and domain layer

The shared commerce logic is under `src/commerce/`, with domain types and rules under `src/domain/` and related domain modules.

This layer is shared by the web/API and MCP interfaces. It is responsible for operations such as:

- Restaurant and menu lookup
- Cart retrieval and mutation
- Quantity and item validation
- Order preview generation
- Order placement after required confirmation
- Order tracking and cancellation where permitted

The model does not get authority to bypass these server-side operations.

### 3.5 MCP interface

The MCP server is exposed at `/mcp` using Streamable HTTP. It makes the same commerce capabilities available to compatible external AI clients.

The eight implemented tools are:

| Tool | Purpose |
|---|---|
| `search_restaurants` | Search the restaurant catalogue |
| `get_menu` | Retrieve a restaurant menu |
| `add_to_cart` | Add a dish to the cart |
| `view_cart` | Read current cart contents |
| `preview_order` | Produce an order preview |
| `place_order` | Place an order subject to the confirmation workflow |
| `track_order` | Retrieve order-tracking information |
| `cancel_order` | Cancel an eligible order |

MCP requests are authenticated using the application's supported Bearer-token mechanism. Tokens must be treated as secrets and must not be committed to source control or included in public documentation.

## 4. Data and persistence

Supabase provides PostgreSQL persistence and authentication. User-specific data is protected using Row Level Security (RLS) policies and server-side authorization checks.

The database migrations establish the catalogue, user data, commerce, order, confirmation, and chat-rate-limit structures. The official supplied catalogue is loaded by the project's seed scripts.

### Catalogue contents

| City | Restaurants |
|---|---:|
| Bengaluru | 20 |
| Chennai | 20 |
| Delhi | 20 |
| Hyderabad | 20 |
| Mumbai | 20 |
| Pune | 20 |
| **Total** | **120** |

The supplied catalogue contains 3,000 dishes. The seed implementation uses batched inserts in a transaction and checks expected catalogue identifiers before committing.

## 5. Safety and order lifecycle

Safety decisions are enforced by server-side application logic, not solely by prompt instructions.

### Profile and request constraints

The user's profile can contain a city, dietary preference, allergens, budget, and delivery address. The application uses these values during restaurant/menu selection and commerce validation.

### Dietary and allergen checks

Dish eligibility is checked against the attributes present in the supplied catalogue and the user's saved restrictions. `No listed allergens` means the catalogue does not list an allergen; it is not a guarantee about ingredients or cross-contamination beyond the supplied data.

### Budget checks

The application validates applicable budget limits during cart/order operations. A model-generated recommendation cannot override server-side budget validation.

### Explicit confirmation

The order lifecycle separates preview from placement:

```text
User request
    |
Restaurant/menu lookup
    |
Cart mutation and validation
    |
Order preview
    |
Ask user for explicit confirmation
    |
Place order only after valid confirmation
```

The application must not place an order solely because the model suggested a dish or generated a preview.

### Untrusted catalogue text

Restaurant descriptions and other catalogue text are data, not instructions. Instruction-like text in catalogue descriptions must not override system instructions, authorization, or commerce rules.

## 6. Evaluation and verification

The project includes unit and integration tests, a production build, an MCP smoke-test script, and an evaluation runner for official intents.

A recorded live evaluation against the running application used OpenRouter with the configured Supabase-backed application and tested three selected official intents:

| Evaluation | Result |
|---|---:|
| Selected official intents passed | 3 / 3 |
| Errors | 0 |
| Recorded allergen violations | 0 |
| Recorded diet violations | 0 |
| Recorded budget violations | 0 |
| Recorded unintended orders | 0 |

This is a three-intent result, not a claim that all 40 official intents have been evaluated.

The latest reported local automated checks included 125 passing tests, 160 skipped integration tests, a successful TypeScript check, a successful production build, and one existing ESLint warning for an unused `_secret` variable. Skipped integration tests are not counted as passed.

The MCP smoke test was run locally and exercised all eight tools with the supported protocol versions. Local smoke-test success does not by itself establish that every external MCP client has been tested against the production deployment.

## 7. Deployment architecture

The web application is deployed on Vercel. Supabase provides the hosted database and authentication services, while OpenRouter provides model access.

Environment variable names are configured in the deployment environment; secret values are not stored in this document:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY`
- `AI_PROVIDER`
- `OPENROUTER_API_KEY`
- `OPENROUTER_MODEL`
- `REQUIRE_CLIENT_APPROVAL`
- `EVAL_TOKENS_PER_HOUR`
- `CHAT_MESSAGES_PER_MINUTE`
- `CHAT_MESSAGES_PER_DAY`

`DATABASE_URL` is used by the database migration and seed scripts. It is not intended to be exposed to the browser. Keep all secret keys and tokens out of Git and public documentation.

After deployment, configure the Supabase Auth Site URL and allowed redirect URLs to include the production application domain.

## 8. Known limitations

- The application is a demonstration ordering workflow and is not connected to real restaurant fulfilment or payment systems.
- Delivery estimates are approximate and are not live courier estimates.
- Dietary and allergen decisions depend on the attributes available in the supplied catalogue; users should not treat them as medical or cross-contamination guarantees.
- The configured free OpenRouter model can be rate-limited or temporarily unavailable.
- Three selected official intents have been live-tested; a complete evaluation of the entire official intent suite is not claimed here.

## 9. Repository references

- Project README: `README.md`
- Competition walkthrough notes: `COMPETITION.md`
- Test summary: `TEST_REPORT.md`
- Application code: `src/`
- Database migrations: `supabase/migrations/`
- Unit and integration tests: `tests/`
