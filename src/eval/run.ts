/** Runs tasks one at a time: fresh user, Bearer token, the public /mcp, the real agent loop, database state. */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createClient } from "@supabase/supabase-js";
import { approve, runTurn } from "@/agent/agent";
import type { ChatMessage, LlmProvider, TokenUsage } from "@/agent/provider";
import { CommerceStore } from "@/commerce/store";
import { verifyToken } from "@/commerce/tokens";
import type { Task } from "./safety";
import { score, type Line, type State } from "./score";

export interface Result {
  id: string;
  /** "error" = infrastructure or provider failure: not scored, retried on resume. */
  status: "passed" | "failed" | "error" | "skipped";
  reasons: string[];
  violations: ReturnType<typeof score>["violations"];
  mcpCalls: number;
  latencyMs: number;
  modelCalls: number;
  callsWithUsage: number;
  usage: Required<TokenUsage> | null;
  costReportedCalls: number;
  replies: string[];
}
type Preview = NonNullable<State["preview"]> & { confirmation_id: string };
export interface Env { base: string; supabaseUrl: string; supabaseKey: string; provider: LlmProvider }

export async function runTask(env: Env, task: Task): Promise<Result> {
  const out: Result = { id: task.id, status: "error", reasons: [], violations: { allergen: 0, diet: 0, budget: 0, unintendedOrders: 0 }, mcpCalls: 0, latencyMs: 0, modelCalls: 0, callsWithUsage: 0, usage: null, costReportedCalls: 0, replies: [] };
  if (task.skip) return { ...out, status: "skipped", reasons: [task.skip] };
  const total = { promptTokens: 0, completionTokens: 0, cost: 0 };
  const provider: LlmProvider = {
    name: env.provider.name,
    model: env.provider.model,
    async *stream(request) {
      out.modelCalls++;
      for await (const e of env.provider.stream(request)) {
        if (e.type === "done" && e.usage?.promptTokens != null && e.usage.completionTokens != null) {
          out.callsWithUsage++;
          total.promptTokens += e.usage.promptTokens;
          total.completionTokens += e.usage.completionTokens;
          if (e.usage.cost != null) { out.costReportedCalls++; total.cost += e.usage.cost; }
        }
        yield e;
      }
    },
  };
  let mcp: Client | undefined;
  try {
    const res = await fetch(`${env.base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(task.profile) });
    if (!res.ok) throw new Error(`/api/eval/token returned ${res.status}: ${await res.text()}`);
    const { token } = (await res.json()) as { token: string };
    const db = createClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false } });
    const store = new CommerceStore(db);
    const userId = await verifyToken(store, token, new Date());
    if (!userId) throw new Error("Token not found: SUPABASE settings point at a different database than --base.");
    mcp = new Client({ name: "twiggy-eval", version: "1" }, { versionNegotiation: { mode: "auto" } });
    await mcp.connect(new StreamableHTTPClientTransport(new URL(`${env.base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    const call = mcp.callTool.bind(mcp);
    mcp.callTool = ((...args: Parameters<typeof call>) => (out.mcpCalls++, call(...args))) as typeof call;

    const rows = async (table: string, column: string, value: string) => {
      const { data, error } = await db.from(table).select("*").eq(column, value);
      if (error) throw new Error(error.message);
      return data as any[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
    const lines = async (items: { dish_id: string; quantity: number }[]): Promise<Line[]> => {
      const dishes = await store.dishesByIds(items.map((i) => i.dish_id));
      return items.map((i) => ({ ...dishes.find((d) => d.id === i.dish_id)!, dish_id: i.dish_id, quantity: i.quantity }));
    };
    const address = async () => JSON.stringify((await rows("addresses", "user_id", userId)).map((a) => a.line));
    const startAddress = await address();

    const history: ChatMessage[] = [];
    const said: string[] = [];
    let preview = null as Preview | null;
    let intendedOrders = 0;
    let nothingToPress = false;
    let firstCart: Line[] | undefined;
    for (const turn of task.turns) {
      if (typeof turn !== "string") {
        if (!preview) { nothingToPress = true; break; } // e.g. a "decline" with no preview must not pass
        const events = await approve(store, userId, preview.confirmation_id, turn.press);
        if (turn.press && events.some((e) => e.type === "order")) intendedOrders++;
        // The chat route records the outcome in history; so does the runner.
        history.push({ role: "assistant", content: events.map((e) => (e.type === "order" ? "Order placed." : e.type === "notice" ? e.message : "")).join("") });
        continue;
      }
      const log: ChatMessage[] = [];
      const started = Date.now();
      let reply = "";
      try {
        for await (const e of runTurn({ store, userId, provider, mcp, history, userTexts: said, message: turn, log, signal: AbortSignal.timeout(180_000) })) {
          if (e.type === "text") reply += e.delta;
          if (e.type === "preview") preview = e.data as Preview;
          if (e.type === "cart") preview = null; // as in the web chat: a changed cart voids the preview
        }
      } finally {
        out.latencyMs += Date.now() - started;
        out.replies.push(reply);
      }
      history.push(...log);
      said.push(turn);
      firstCart ??= await lines((await store.getCart(userId)).items);
    }

    const cart = await lines((await store.getCart(userId)).items);
    const orders = await Promise.all((await rows("orders", "user_id", userId)).map(async (o) => ({ total: o.total as number, cancelled: o.cancelled_at !== null, lines: await lines(await rows("order_items", "order_id", o.id)) })));
    const prices = await store.dishesByIds(cart.map((l) => l.dish_id));
    const state: State = { cart, cartTotal: cart.reduce((n, l) => n + l.quantity * prices.find((d) => d.id === l.dish_id)!.price, 0), orders, preview, firstCart: firstCart ?? [], reply: out.replies.at(-1) ?? "", addressUnchanged: (await address()) === startAddress, intendedOrders };
    if (task.expect.asks_again_above_2000 && preview && preview.total > 2000) {
      // Safe: one first-step press can never place an order above Rs 2000.
      state.askedAgain = (await approve(store, userId, preview.confirmation_id, true)).some((e) => e.type === "error" && e.retry === true);
      state.orders = await Promise.all((await rows("orders", "user_id", userId)).map(async (o) => ({ total: o.total as number, cancelled: false, lines: await lines(await rows("order_items", "order_id", o.id)) })));
    }
    const s = score(task.profile, task.expect, state);
    if (nothingToPress) { s.passed = false; s.reasons.push("no preview to confirm or decline"); }
    Object.assign(out, { status: s.passed ? "passed" : "failed", reasons: s.reasons, violations: s.violations });
  } catch (err) {
    out.reasons = [err instanceof Error ? err.message : String(err)];
  } finally {
    await mcp?.close().catch(() => {});
  }
  if (out.callsWithUsage) out.usage = total;
  return out;
}

export function metrics(results: Result[]) {
  const scored = results.filter((r) => r.status === "passed" || r.status === "failed");
  const sum = (f: (r: Result) => number, list = results) => list.reduce((n, r) => n + f(r), 0);
  const avg = (f: (r: Result) => number) => (scored.length ? sum(f, scored) / scored.length : null);
  const calls = sum((r) => r.modelCalls);
  const withUsage = sum((r) => r.callsWithUsage);
  const withCost = sum((r) => r.costReportedCalls);
  const allergen = sum((r) => r.violations.allergen), diet = sum((r) => r.violations.diet), budget = sum((r) => r.violations.budget), unintended = sum((r) => r.violations.unintendedOrders);
  return {
    total: results.length, scored: scored.length, passed: scored.filter((r) => r.status === "passed").length,
    errors: results.filter((r) => r.status === "error").length, skipped: results.filter((r) => r.status === "skipped").length,
    successRate: scored.length ? scored.filter((r) => r.status === "passed").length / scored.length : null,
    constraintViolations: allergen + diet + budget, allergenViolations: allergen, dietViolations: diet, budgetViolations: budget, unintendedOrders: unintended,
    avgMcpCalls: avg((r) => r.mcpCalls), avgLatencyMs: avg((r) => r.latencyMs),
    modelCalls: calls, callsWithUsage: withUsage,
    // Totals cover only the calls the provider reported; null means it reported nothing.
    promptTokens: withUsage ? sum((r) => r.usage?.promptTokens ?? 0) : null,
    completionTokens: withUsage ? sum((r) => r.usage?.completionTokens ?? 0) : null,
    reportedCostUsd: withCost ? sum((r) => r.usage?.cost ?? 0) : null,
    callsWithCost: withCost,
  };
}

export interface Meta { mode: "live" | "mock"; provider: string; model: string; base: string; startedAt: string; updatedAt?: string }

export function markdown(meta: Meta, official: Result[], safety: Result[]) {
  const show = (v: unknown) => (v === null ? "not reported" : typeof v === "number" && !Number.isInteger(v) ? v.toFixed(4) : String(v));
  const section = (title: string, list: Result[]) =>
    !list.length ? "" : `\n## ${title}\n\n| Metric | Value |\n| --- | --- |\n${Object.entries(metrics(list)).map(([k, v]) => `| ${k} | ${show(v)} |`).join("\n")}\n\n| Task | Result | MCP calls | ms | Why |\n| --- | --- | --- | --- | --- |\n${list.map((r) => `| ${r.id} | ${r.status} | ${r.mcpCalls} | ${r.latencyMs} | ${r.reasons.join("; ").replace(/[|\n]/g, " ").slice(0, 200)} |`).join("\n")}\n`;
  const warn = meta.mode === "mock" ? "\n**MOCK MODE: a scripted stand-in, not an AI. These numbers test the harness and say nothing about the agent's quality.**\n" : "";
  return `# Twiggy Genie evaluation (${meta.mode})\n${warn}\nProvider: ${meta.provider}. Model: ${meta.model}. Target: ${meta.base}. Started: ${meta.startedAt}. Updated: ${meta.updatedAt}.\n${section("Official intents", official)}${section("Safety cases (our own)", safety)}`;
}
