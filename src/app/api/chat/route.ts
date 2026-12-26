import { approve, runTurn, type AgentEvent } from "@/agent/agent";
import { ProviderNotAvailableError, type ChatMessage } from "@/agent/provider";
import { createProvider } from "@/agent/registry";
import { CommerceError } from "@/commerce/errors";
import { authenticate, errorResponse, handle, jsonBody } from "@/commerce/http";
import { getCart } from "@/commerce/service";
import { CommerceStore } from "@/commerce/store";
import { getServerEnv } from "@/config/env";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
// A turn can take several model calls; Vercel's shorter default would cut the stream.
export const maxDuration = 60;

const orderText = (data: unknown) => {
  const o = data as { total: number; eta_minutes: number; order_id: string };
  return `Order placed: ₹${o.total}, about ${o.eta_minutes} minutes. Order ID ${o.order_id}`;
};

/** One conversation per user. Every query is filtered by the authenticated user id. */
async function conversation(userId: string) {
  const db = createAdminClient();
  const found = await db.from("chat_threads").select("id").eq("user_id", userId).order("created_at").limit(1);
  const thread = found.data?.[0] ?? (await db.from("chat_threads").insert({ user_id: userId }).select("id").single()).data;
  if (!thread) throw new Error("Could not open the conversation.");
  const rows = await db.from("chat_messages").select("parts").eq("thread_id", thread.id).eq("user_id", userId).order("id", { ascending: false }).limit(200);
  if (rows.error) throw new Error(rows.error.message);
  const all = rows.data.map((r) => r.parts as ChatMessage).reverse();
  const save = async (messages: ChatMessage[]) => {
    const res = await db.from("chat_messages").insert(messages.map((m) => ({ thread_id: thread.id, user_id: userId, role: m.role, parts: m })));
    if (res.error) throw new Error(res.error.message);
  };
  // Stated allergies are read from every user message, not just the recent window.
  const said = await db.from("chat_messages").select("parts").eq("thread_id", thread.id).eq("user_id", userId).eq("role", "user").order("id", { ascending: false }).limit(1000);
  if (said.error) throw new Error(said.error.message);
  const userTexts = said.data.map((r) => (r.parts as ChatMessage).content ?? "").reverse(); // oldest first
  return { all, save, userTexts };
}

export const GET = (request: Request) =>
  handle(request, async ({ store, userId, now }) => ({
    messages: (await conversation(userId)).all.filter((m) => m.role !== "tool" && m.content).map(({ role, content }) => ({ role, content })),
    cart: await getCart(store, userId, now),
  }));

export async function POST(request: Request) {
  try {
    const userId = await authenticate(request);
    const body = (await jsonBody(request)) as { message?: unknown; confirmation_id?: unknown; accept?: unknown; second?: unknown };
    const message = typeof body.message === "string" ? body.message.trim() : "";
    if (typeof body.confirmation_id !== "string" && (!message || message.length > 1000)) {
      throw new CommerceError("INVALID_INPUT", "Send a message of up to 1000 characters.");
    }
    const admin = createAdminClient();
    const store = new CommerceStore(admin);
    // Only messages cost model calls; Confirm and Decline are never blocked.
    if (typeof body.confirmation_id !== "string") {
      const env = getServerEnv();
      const slot = await admin.rpc("take_chat_slot", { p_user: userId, p_per_minute: env.chatPerMinute, p_per_day: env.chatPerDay });
      if (slot.error) throw new Error(slot.error.message);
      if (!slot.data) throw new CommerceError("RATE_LIMITED", "Too many messages. Wait a minute and try again.");
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(out) {
        const send = (e: AgentEvent) => { try { out.enqueue(encoder.encode(JSON.stringify(e) + "\n")); } catch {} };
        try {
          if (typeof body.confirmation_id === "string") {
            const events = await approve(store, userId, body.confirmation_id, body.accept === true, body.second === true ? 2 : 1);
            events.forEach(send);
            // Remember the outcome so the next turn (and a reload) knows about it.
            const done = events.map((e) => (e.type === "order" ? orderText(e.data) : e.type === "notice" ? e.message : "")).join("");
            if (done) await (await conversation(userId)).save([{ role: "assistant", content: done }]);
          } else {
            const env = getServerEnv();
            const provider = createProvider(env.aiProvider, { apiKey: env.openrouterApiKey, model: env.aiModel });
            const { all, save, userTexts } = await conversation(userId);
            // Recent turns only, starting at a user message so tool results are never orphaned.
            const recent = all.slice(-30);
            const history = recent.slice(Math.max(0, recent.findIndex((m) => m.role === "user")));
            const log: ChatMessage[] = [];
            const turn = runTurn({ store, userId, provider, history, message, signal: request.signal, userTexts, log });
            try {
              for await (const e of turn) send(e);
            } finally {
              // Saved even on failure: the cart may already have changed.
              if (log.length) await save(log);
            }
          }
        } catch (err) {
          console.error(err);
          send({ type: "error", message: err instanceof ProviderNotAvailableError ? err.message : "Something went wrong. Check your cart before retrying." });
        }
        try { out.close(); } catch {}
      },
    });
    return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
  } catch (err) {
    return errorResponse(err);
  }
}
