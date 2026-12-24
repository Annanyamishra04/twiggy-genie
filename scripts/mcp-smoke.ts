/**
 * End-to-end check of a running deployment with the official MCP client:
 *   npm run mcp:smoke -- https://your-app.vercel.app
 * It creates one evaluation user and, per protocol, places one order above Rs 2000 and cancels it.
 * The 2026-07-28 pass answers the approval questions "yes" automatically: it is a test, not a person.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = Record<string, any>;

async function main() {
  const res = await fetch(`${base}/api/eval/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru", budget: 20000 }),
  });
  if (!res.ok) throw new Error(`/api/eval/token returned ${res.status}: ${await res.text()}`);
  const { token } = (await res.json()) as { token: string };

  for (const mode of ["legacy", "auto"] as const) {
    const asks = mode === "auto";
    const client = new Client(
      { name: "twiggy-smoke", version: "1" },
      { versionNegotiation: { mode }, ...(asks && { capabilities: { elicitation: { form: {} } } }) },
    );
    if (asks) {
      client.setRequestHandler("elicitation/create", async (request) => {
        console.log(`  asked: ${request.params.message}`);
        return { action: "accept" as const, content: { approve: true } };
      });
    }
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    const { tools } = await client.listTools();
    console.log(`protocol ${client.getNegotiatedProtocolVersion()}: ${tools.map((t) => t.name).join(", ")}`);

    const call = async (name: string, args: Data = {}) => {
      const r = await client.callTool({ name, arguments: args });
      if (r.isError) throw new Error(`${name}: ${(r.content as { text: string }[])[0]?.text}`);
      console.log(`  ok ${name}`);
      return r.structuredContent as Data;
    };

    const found = await call("search_restaurants", { open_now: true, limit: 1 });
    const restaurant = found.restaurants[0];
    if (!restaurant) console.log("  No restaurant is open right now (IST), so ordering was not exercised.");
    else {
      const menu = await call("get_menu", { restaurant_id: restaurant.id, only_allowed: true });
      const dish = menu.dishes[0];
      const quantity = Math.min(20, Math.floor(2000 / dish.price) + 1);
      await call("add_to_cart", { dish_id: dish.id, quantity, replace_cart: true });
      await call("view_cart");
      const preview = await call("preview_order");
      const ids: Data = { confirmation_id: preview.confirmation_id };
      if (!asks && preview.requires_second_approval) {
        const first = await client.callTool({ name: "place_order", arguments: ids });
        const { error } = JSON.parse((first.content as { text: string }[])[0]!.text) as Data;
        if (error?.code !== "SECOND_CONFIRMATION_REQUIRED") throw new Error(`place_order: ${JSON.stringify(error)}`);
        console.log("  ok second confirmation requested");
        ids.second_confirmation_id = error.details.second_confirmation_id;
      }
      const order = await call("place_order", ids);
      await call("track_order", { order_id: order.order_id });
      await call("cancel_order", { order_id: order.order_id });
    }
    await client.close();
  }
  console.log(`\nToken for manual use (expires in 7 days): ${token}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
