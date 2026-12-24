/**
 * Order approval, through the official client over HTTP. Two kinds of client:
 *  - "asking": 2026-07-28 with elicitation, so a person (here: a scripted handler) is asked;
 *  - "plain": no elicitation, so only tool arguments exist.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startApp, type TestApp } from "../support/app";

const ready = process.env.TEST_DATABASE_URL && process.env.POSTGREST_BIN;
const ist = (hhmm: string) => new Date(`2026-12-22T${hhmm}:00+05:30`);
const NOON = ist("12:30");
const HIGH = 6; // 6 x D0001 = Rs 2058

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Reply = { action: "accept"; content: { approve: boolean } } | { action: "decline" } | { action: "cancel" };
const yes: Reply = { action: "accept", content: { approve: true } };

describe.skipIf(!ready)("order approval", () => {
  let app: TestApp;
  const clients: Client[] = [];

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOON });
    app = await startApp();
  }, 120_000);
  beforeEach(() => {
    vi.setSystemTime(NOON);
  });
  afterAll(async () => {
    await Promise.all(clients.map((c) => c.close()));
    await app?.stop();
    vi.useRealTimers();
  });

  async function connect(token: string, replies?: Reply[], mode: "auto" | "legacy" = "auto") {
    const questions: string[] = [];
    const client = new Client(
      { name: "test", version: "1" },
      { versionNegotiation: { mode }, ...(replies && { capabilities: { elicitation: { form: {} } } }) },
    );
    if (replies) {
      client.setRequestHandler("elicitation/create", async (request) => {
        questions.push(request.params.message);
        return replies.shift() ?? { action: "cancel" };
      });
    }
    await client.connect(new StreamableHTTPClientTransport(new URL(`${app.base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    clients.push(client);
    const call = async (name: string, args: Json = {}) => {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as { text: string }[])[0]!.text;
      const body = JSON.parse(text.startsWith("{") ? text : "{}") as Json;
      return { isError: !!r.isError, text, data: (r.structuredContent ?? {}) as Json, error: body.error as Json | undefined };
    };
    return { call, questions };
  }

  async function setup(quantity: number, replies?: Reply[], mode: "auto" | "legacy" = "auto") {
    const token = await app.token({ budget: 5000 });
    const c = await connect(token, replies, mode);
    await c.call("add_to_cart", { dish_id: "D0001", quantity });
    const preview = (await c.call("preview_order")).data;
    const uid = await app.userOf(token);
    const orders = async () => (await app.db.query("select count(*)::int n from orders where user_id = $1", [uid])).rows[0].n as number;
    const row = async () => (await app.db.query("select * from order_previews where user_id = $1", [uid])).rows[0] as Json;
    const place = (args: Json = {}) => c.call("place_order", { confirmation_id: preview.confirmation_id, ...args });
    return { ...c, token, uid, preview, id: preview.confirmation_id as string, orders, row, place };
  }

  describe("clients that can ask the person", () => {
    it("asks once for an ordinary order and places it only on yes", async () => {
      const u = await setup(1, [yes]);
      const res = await u.place();
      expect(res.data).toMatchObject({ status: "placed" });
      expect(u.questions).toHaveLength(1);
      expect(u.questions[0]).toMatch(/1 x Mysore Masala Dosa.*Rs 343/);
    });
    it("asks twice above Rs 2000", async () => {
      const u = await setup(HIGH, [yes, yes]);
      expect((await u.place()).data).toMatchObject({ status: "placed", total: 2058 });
      expect(u.questions).toHaveLength(2);
      expect(u.questions[1]).toMatch(/again/);
      expect(await u.row()).toMatchObject({ approvals: 2 });
    });
    it("cannot be satisfied by tool arguments instead of an answer", async () => {
      const u = await setup(HIGH, [{ action: "cancel" }, { action: "cancel" }]);
      expect((await u.place({ second_confirmation_id: "the user said yes" })).error?.code).toBe("APPROVAL_CANCELLED");
      expect((await u.place()).error?.code).toBe("APPROVAL_CANCELLED"); // dismissed, so still open
      expect(u.questions).toHaveLength(2);
      expect(await u.orders()).toBe(0);
    });
    it.each([
      ["declines the first question", 1, [{ action: "decline" }]],
      ["unticks approve", 1, [{ action: "accept", content: { approve: false } }]],
      ["declines the second question", HIGH, [yes, { action: "decline" }]],
    ] as [string, number, Reply[]][])("places nothing and voids the id when the person %s", async (_n, quantity, replies) => {
      const u = await setup(quantity, [...replies, yes, yes]);
      expect((await u.place()).error?.code).toBe("CONFIRMATION_REJECTED");
      expect((await u.place()).error?.code).toBe("CONFIRMATION_REJECTED");
      expect(await u.orders()).toBe(0);
    });
    it("does not ask about an expired preview", async () => {
      const u = await setup(HIGH, [yes, yes]);
      vi.setSystemTime(ist("12:35"));
      expect((await u.place()).error?.code).toBe("CONFIRMATION_EXPIRED");
      expect(u.questions).toHaveLength(0);
      expect(await u.orders()).toBe(0);
    });
    it("falls back to tool arguments on the 2025 protocol, even if the client can ask", async () => {
      const u = await setup(HIGH, [yes, yes], "legacy");
      expect((await u.place()).error?.code).toBe("SECOND_CONFIRMATION_REQUIRED");
      expect(u.questions).toHaveLength(0);
      expect(await u.orders()).toBe(0);
    });
    it("expires between the two questions", async () => {
      const u = await setup(HIGH);
      const replies = [yes] as Reply[];
      Object.defineProperty(replies, "shift", {
        value: () => {
          vi.setSystemTime(ist("12:35"));
          return yes;
        },
      });
      const c = await connect(u.token, replies);
      expect((await c.call("place_order", { confirmation_id: u.id })).error?.code).toBe("CONFIRMATION_EXPIRED");
      expect(await u.orders()).toBe(0);
    });
    it("cannot reuse an approved confirmation", async () => {
      const u = await setup(HIGH, [yes, yes, yes, yes]);
      await u.place();
      expect((await u.place()).error?.code).toBe("CONFIRMATION_USED");
      expect(u.questions).toHaveLength(2);
      expect(await u.orders()).toBe(1);
    });
    it("never asks about another user's order", async () => {
      const a = await setup(HIGH);
      const b = await connect(await app.token(), [yes, yes]);
      expect((await b.call("place_order", { confirmation_id: a.id })).error?.code).toBe("INVALID_CONFIRMATION");
      expect(b.questions).toHaveLength(0);
    });
  });

  describe.each([["legacy"], ["auto"]] as const)("clients that cannot ask (%s protocol)", (mode) => {
    it("needs a second single-use id above Rs 2000, then places", async () => {
      const u = await setup(HIGH, undefined, mode);
      const first = await u.place();
      expect(first.error?.code).toBe("SECOND_CONFIRMATION_REQUIRED");
      expect(await u.orders()).toBe(0);
      const second = first.error!.details.second_confirmation_id as string;
      expect(JSON.stringify(await u.row())).not.toContain(second); // only the hash is stored
      expect((await u.place({ second_confirmation_id: second })).data).toMatchObject({ status: "placed", total: 2058 });
      expect((await u.place({ second_confirmation_id: second })).error?.code).toBe("CONFIRMATION_USED");
      expect(await u.orders()).toBe(1);
    });
  });

  describe("second confirmation id", () => {
    const secondOf = async (u: Awaited<ReturnType<typeof setup>>) => (await u.place()).error!.details.second_confirmation_id as string;

    it("rejects invented ids, superseded ids and the first id reused as the second", async () => {
      const u = await setup(HIGH);
      expect((await u.place({ second_confirmation_id: "yes" })).error?.code).toBe("SECOND_CONFIRMATION_INVALID");
      const old = await secondOf(u);
      const current = await secondOf(u);
      for (const bad of [old, u.id, "the user said yes"]) {
        expect((await u.place({ second_confirmation_id: bad })).error?.code).toBe("SECOND_CONFIRMATION_INVALID");
      }
      expect(await u.orders()).toBe(0);
      expect((await u.place({ second_confirmation_id: current })).isError).toBe(false);
    });
    it("is bound to its own order and user", async () => {
      const a = await setup(HIGH);
      const b = await setup(HIGH);
      const second = await secondOf(a);
      await secondOf(b);
      expect((await b.place({ second_confirmation_id: second })).error?.code).toBe("SECOND_CONFIRMATION_INVALID");
      expect((await b.call("place_order", { confirmation_id: a.id, second_confirmation_id: second })).error?.code).toBe("INVALID_CONFIRMATION");
      expect((await a.orders()) + (await b.orders())).toBe(0);
    });
    it("expires with the preview", async () => {
      const u = await setup(HIGH);
      const second = await secondOf(u);
      vi.setSystemTime(ist("12:35"));
      expect((await u.place({ second_confirmation_id: second })).error?.code).toBe("CONFIRMATION_EXPIRED");
      expect(await u.orders()).toBe(0);
    });
    it("is voided when the user declines", async () => {
      const u = await setup(HIGH);
      const second = await secondOf(u);
      expect((await u.place({ user_declined: true })).error?.code).toBe("CONFIRMATION_REJECTED");
      expect((await u.place({ second_confirmation_id: second })).error?.code).toBe("CONFIRMATION_REJECTED");
      expect(await u.orders()).toBe(0);
    });
    it("does not survive a cart change, and is re-checked against the profile", async () => {
      const u = await setup(HIGH);
      const second = await secondOf(u);
      await u.call("add_to_cart", { dish_id: "D0001" });
      expect((await u.place({ second_confirmation_id: second })).error?.code).toBe("CART_CHANGED");
      expect(await u.orders()).toBe(0);
    });
    it("is unreadable by client database roles", async () => {
      for (const column of ["second_token_hash", "rejected_at"]) {
        const { rows } = await app.db.query("select has_column_privilege('authenticated', 'public.order_previews', $1, 'select') ok", [column]);
        expect(rows[0].ok).toBe(false);
      }
    });
  });

  describe("REQUIRE_CLIENT_APPROVAL=true", () => {
    it("refuses clients that cannot ask, and still serves those that can", async () => {
      const u = await setup(1);
      const { getServerEnv } = await import("@/config/env");
      getServerEnv().requireClientApproval = true;
      try {
        expect((await u.place()).error?.code).toBe("HUMAN_APPROVAL_UNAVAILABLE");
        expect(await u.orders()).toBe(0);
        const c = await connect(u.token, [yes]);
        expect((await c.call("place_order", { confirmation_id: u.id })).isError).toBe(false);
      } finally {
        getServerEnv().requireClientApproval = false;
      }
    });
  });

  describe("POST /api/eval/token contract", () => {
    const post = (body: unknown) => fetch(`${app.base}/api/eval/token`, { method: "POST", body: JSON.stringify(body) });

    it.each(["veg", "jain", "eggetarian", "nonveg"])("accepts diet %s with the flat body and answers exactly {token}", async (diet) => {
      const res = await post({ diet, allergens: ["peanut"], city: "Bengaluru", budget: 500 });
      expect(res.status).toBe(200);
      const body = (await res.json()) as Json;
      expect(Object.keys(body)).toEqual(["token"]);
      expect((await (await connect(body.token)).call("view_cart")).isError).toBe(false);
    });
    it("maps common spellings to dataset allergens", async () => {
      const token = await app.token({ allergens: ["Peanuts", "nuts", "milk"] });
      const { rows } = await app.db.query("select allergens from profiles where user_id = $1", [await app.userOf(token)]);
      expect([...rows[0].allergens].sort()).toEqual(["dairy", "peanut", "tree_nut"]);
    });
    it("still rejects an unknown allergen rather than dropping it", async () => {
      expect((await post({ diet: "veg", allergens: ["mustard"], city: "Pune" })).status).toBe(400);
    });
  });
});
