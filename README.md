# 🧞 Twiggy Genie

**Food ordering through conversation — from the web app or any AI assistant that supports MCP.**

Twiggy Genie is an AI-powered food-ordering application built around a shared commerce layer. Users can discover restaurants, set dietary and budget preferences, chat with Genie in English or Hinglish, build a cart, review orders, and explicitly confirm them.

External AI assistants can use the same restaurant, menu, cart, and order workflows through the Model Context Protocol (MCP).

**Live Demo:** https://twiggy-genie-tawny-theta.vercel.app

**GitHub Repository:** https://github.com/Annanyamishra04/twiggy-genie

> Built for India AI Open — AI Engineer Build Round 2. Twiggy Genie is a competition demo using a supplied restaurant catalogue. It does not send orders to real restaurants, collect payments, or dispatch delivery partners.

---

## ✨ Key Features

- **AI-Powered Food Ordering:** Order food using natural language in English or Hinglish.
- **Restaurant Discovery:** Browse 120 restaurants across six Indian cities.
- **Smart Menu Search:** Search restaurants, cuisines, and dishes.
- **Personalized Food Profiles:** Set dietary preferences, allergies, city, budget, and delivery address.
- **Intelligent Cart Management:** Add items, update quantities, and review totals.
- **Budget Enforcement:** Server-side checks prevent orders exceeding applicable budget limits.
- **Dietary and Allergen Safety:** Validate dishes against user preferences and restrictions.
- **Order Preview:** Review the complete order before placing it.
- **Explicit Confirmation:** Orders are never placed merely because the AI suggests them.
- **Order Tracking and Cancellation:** Manage demo orders through supported workflows.
- **MCP Integration:** Allow external AI assistants to interact with the same ordering system.

---

## 🍽️ Official Restaurant Catalogue

The competition dataset contains **120 restaurants and 3,000 dishes**.

| City | Restaurants |
|---|---:|
| Bengaluru | 20 |
| Chennai | 20 |
| Delhi | 20 |
| Hyderabad | 20 |
| Mumbai | 20 |
| Pune | 20 |
| **Total** | **120** |

The original restaurant and dish identifiers and supplied attributes are preserved.

The Discover experience supports:
- All Cities selection
- Individual city filters
- Cuisine filters
- Restaurant search
- Menu browsing
- Open Now filtering
- Pagination and Load More

---

## 🛒 How It Works

1. Users sign up or sign in.
2. They configure their food profile and delivery address.
3. They browse restaurants or ask Genie for a suitable meal.
4. The AI agent searches actual restaurant and menu data.
5. Suitable dishes are added to the cart.
6. Server-side business rules validate the cart.
7. Genie prepares an order preview.
8. The user explicitly confirms the order.
9. The order can be tracked or cancelled through the supported workflow.

---

## 🛡️ Safety and Business Rules

Twiggy Genie uses server-side commerce validation instead of relying only on AI instructions.

**Dietary Restrictions**
- Jain
- Vegetarian
- Eggetarian
- Non-vegetarian

**Allergen Restrictions**

The application checks selected profile allergens against catalogue information during menu selection and cart/order operations.

**Budget Enforcement**

The user's configured budget and stricter request-specific limits are enforced through server-side validation.

**Order Confirmation**

An order preview is separate from actual order placement. Explicit user approval is required before an order is placed.

**Prompt Injection Protection**

Restaurant descriptions are treated as untrusted catalogue data. Instruction-like text inside descriptions must not override system instructions or commerce restrictions.

**User Data Protection**

Supabase authentication and Row Level Security protect user-specific profile, address, cart, and order data.

Secret credentials remain server-side.

### Known Limitations

- This is a demonstration commerce workflow, not a live restaurant marketplace.
- No real payment processing or restaurant dispatch is implemented.
- Delivery estimates are approximate.
- Allergen checks depend on supplied dataset information and do not guarantee absence of cross-contamination.
- The free OpenRouter model can experience rate limits or temporary provider unavailability.
- Some natural-language restriction detection uses keyword matching; important preferences should be saved in the user profile.

---

## 🏗️ Technology Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16, React 19 |
| Language | TypeScript |
| Backend | Next.js API Routes |
| Database | Supabase PostgreSQL |
| Authentication | Supabase Auth |
| Security | Supabase RLS |
| AI Integration | OpenRouter |
| Agent Integration | Model Context Protocol (MCP) |
| Validation | Zod |
| Testing | Vitest, ESLint, TypeScript |
| Deployment | Vercel |

---

## 🧠 System Architecture

```text
              User
               |
       -------------------
       |                 |
    Web App         External AI
       |                 |
   Genie Agent      MCP Client
       |                 |
       ------- MCP / Tools
               |
       Shared Commerce
           Service
               |
       Server-side Rules
               |
       Supabase Database
```

The web application, AI agent, REST API, and MCP server share the same core commerce operations.

This keeps restaurant search, menu retrieval, budget validation, dietary restrictions, cart operations, and order confirmation consistent across interfaces.

### Main Project Structure

```text
twiggy-genie/
│
├── data/
│   └── Official restaurant and dish dataset
│
├── scripts/
│   ├── Database migration scripts
│   ├── Database seed scripts
│   ├── MCP smoke tests
│   └── Evaluation runner
│
├── supabase/
│   └── migrations/
│
├── src/
│   ├── agent/
│   │   ├── AI provider integration
│   │   ├── Agent orchestration
│   │   └── Request interpretation
│   │
│   ├── app/
│   │   ├── Landing page
│   │   ├── Restaurant discovery
│   │   ├── Account and profile
│   │   ├── AI chat
│   │   └── API routes
│   │
│   ├── commerce/
│   │   ├── Shared commerce service
│   │   ├── Cart operations
│   │   ├── Orders
│   │   └── Token management
│   │
│   ├── domain/
│   │   ├── Catalogue models
│   │   ├── Dietary rules
│   │   ├── Allergen rules
│   │   └── Budget validation
│   │
│   ├── mcp/
│   │   └── MCP server and tools
│   │
│   └── lib/
│       └── Supabase clients
│
├── tests/
│   ├── unit/
│   └── integration/
│
├── README.md
├── TEST_REPORT.md
├── COMPETITION.md
└── package.json
```

---

## ⚙️ Local Setup

### Requirements

- Node.js 22 or newer
- npm
- Supabase project
- OpenRouter API key for live AI interactions
- PostgreSQL connection string for database setup scripts

### 1. Clone the repository

```bash
git clone https://github.com/Annanyamishra04/twiggy-genie.git

cd twiggy-genie
```

### 2. Install dependencies

```bash
npm ci
```

### 3. Configure environment variables

Create a `.env` file using `.env.example`.

Required variables:

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=

DATABASE_URL=

AI_PROVIDER=openrouter
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openrouter/free

REQUIRE_CLIENT_APPROVAL=true

EVAL_TOKENS_PER_HOUR=20
CHAT_MESSAGES_PER_MINUTE=10
CHAT_MESSAGES_PER_DAY=200
```

**Security:** Never commit `.env` or expose API keys, database passwords, or access tokens.

`DATABASE_URL` is used by database migration and seeding scripts, not required by the deployed application's normal runtime.

### 4. Database Setup

For a fresh Supabase project:

```bash
npm run db:migrate
npm run db:seed
```

The seed script inserts the supplied 120 restaurants and 3,000 dishes using optimized batches inside a transaction.

For an already configured project, do not rerun migrations or seeding unnecessarily.

### 5. Start the development server

```bash
npm run dev
```

Open:

http://localhost:3000

---

## 🌐 Application Routes

| Route | Purpose |
|---|---|
| `/` | Landing page |
| `/login` | Sign up and sign in |
| `/account` | User profile and preferences |
| `/restaurants` | Restaurant discovery |
| `/chat` | AI food-ordering assistant |
| `/mcp` | MCP Streamable HTTP endpoint |
| `/api/health` | Health check |
| `/api/catalogue` | Restaurant catalogue API |

---

## 🔌 MCP Integration

Twiggy Genie exposes an MCP Streamable HTTP server.

**Production MCP Endpoint:**

```text
https://twiggy-genie-tawny-theta.vercel.app/mcp
```

### Available MCP Tools

| Tool | Description |
|---|---|
| `search_restaurants` | Search restaurants using city, cuisine, and preference filters |
| `get_menu` | Retrieve restaurant menus |
| `add_to_cart` | Add dishes to the user's cart |
| `view_cart` | View cart contents |
| `preview_order` | Generate an order preview |
| `place_order` | Place an order through the confirmation workflow |
| `track_order` | Track an existing order |
| `cancel_order` | Cancel an eligible order |

### Obtain an Evaluation Token

```bash
curl -X POST "https://twiggy-genie-tawny-theta.vercel.app/api/eval/token" \
  -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":600}'
```

The response contains a temporary Bearer token.

Treat this token as a password. Never publish it or commit it to GitHub.

### MCP Client Configuration

```text
Server URL:
https://twiggy-genie-tawny-theta.vercel.app/mcp

Transport:
Streamable HTTP

Authorization:
Bearer YOUR_EVALUATION_TOKEN
```

For order placement, the external AI client must follow the server's confirmation workflow.

### MCP Local Smoke Test

Start the application:

```bash
npm run dev
```

In another terminal:

```bash
npm run mcp:smoke -- http://localhost:3000
```

The smoke test exercises restaurant search, menu retrieval, cart operations, order preview, placement, tracking, and cancellation.

---

## 🧪 Testing and Evaluation

### Automated Checks

Run:

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

Some integration tests require a dedicated test database and additional test configuration. Skipped tests should not be counted as passed.

### OpenRouter Preflight

```bash
npm run eval -- --mode live --check
```

### Run Official Evaluation Intents

```bash
npm run eval -- --mode live --base http://localhost:3000 --ids 1-3 --suite official --out reports/live-final-3
```

Evaluation reports are generated in JSON and Markdown format.

### Latest Verified Results

| Verification | Result |
|---|---|
| Automated unit tests | 125 passed |
| Integration tests | 160 skipped |
| TypeScript | Passed |
| ESLint | 0 errors, 1 existing warning |
| Production build | Passed |
| MCP smoke test | All 8 tools passed locally |
| Official live evaluation | 3 of 3 selected intents passed |

**Live evaluation:** The three selected official intents were tested against the running application using OpenRouter and the configured Supabase database.

All three passed with zero recorded dietary, allergen, budget, or unintended-order violations.

This result represents a three-intent sample, not the entire 40-intent competition benchmark.

OpenRouter free models may be rate-limited, and live performance can vary depending on provider availability.

---

## 🚀 Deployment on Vercel

1. Import the GitHub repository into Vercel.
2. Select `Annanyamishra04/twiggy-genie`.
3. Keep the root directory as `./`.
4. Use the default Next.js build command:

```bash
npm run build
```

5. Add the required environment variables to the Production environment.
6. Deploy the project.
7. Configure Supabase Authentication redirect URLs using the deployed production domain.
8. Verify signup, login, restaurant discovery, AI chat, and order preview.

**Production Website:**

https://twiggy-genie-tawny-theta.vercel.app

After changing Vercel environment variables, redeploy the application so the new configuration is applied.

---

## 🎯 Competition Demo Walkthrough

A suggested 20-minute presentation:

| Section | Time |
|---|---:|
| Problem statement and product overview | 2 min |
| User profile and preferences | 2 min |
| Restaurant discovery and catalogue | 3 min |
| AI chat and conversational ordering | 4 min |
| Cart, order preview, and confirmation | 2 min |
| MCP architecture and tools | 3 min |
| Technical architecture, safety, and evaluation | 4 min |
| **Total** | **20 min** |

### Key Points to Demonstrate

- Natural-language food ordering.
- English and Hinglish understanding.
- Restaurant discovery across six cities.
- Dietary and allergen restrictions.
- Budget-aware ordering.
- Server-side validation.
- Explicit order confirmation.
- MCP integration with external AI assistants.
- Shared commerce architecture.

---

## 📌 Project Limitations and Future Improvements

Potential future improvements include:

- Integration with live restaurant ordering platforms.
- Real-time delivery tracking.
- Payment gateway integration.
- More advanced ingredient and allergen verification.
- Improved AI provider fallback and rate-limit resilience.
- Comprehensive evaluation across the complete official intent suite.
- Expanded integration testing with a dedicated test environment.

---

## 📄 License and Dataset

This repository contains the Twiggy Genie project implementation and the supplied competition dataset.

The restaurant catalogue and dish data are provided for the intended competition demonstration and evaluation.

---

**Built with care for conversational food ordering. 🧞**

## 👩‍💻 Author

**Annanya Mishra**

Creator and Developer of Twiggy Genie

- GitHub: [@Annanyamishra04](https://github.com/Annanyamishra04)

Designed and developed with AI-assisted coding tools, with hands-on work across application architecture, frontend, backend, database integration, MCP implementation, security, testing, and deployment.
