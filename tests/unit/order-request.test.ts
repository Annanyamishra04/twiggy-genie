import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { isOrderRequest } from "@/agent/order-request";

describe("isOrderRequest", () => {
  it.each(["get me a light jain lunch", "Order me a vegetarian dinner", "get me something mild for lunch", "please order dinner without peanuts", "dinner order kar do", "jain khana mangwa do"])("is an order: %s", (m) => {
    expect(isOrderRequest(m)).toBe(true);
  });
  it.each(["Suggest some lunch options", "get me some lunch ideas", "what should I order for dinner?", "don't order lunch", "get me something", "get me food", "lunch options dikhao", "track my dinner order", "Under 500 mein dinner suggest karo"])("is not: %s", (m) => {
    expect(isOrderRequest(m)).toBe(false);
  });
  it("never forces an official intent that expects a question", () => {
    const intents = JSON.parse(fs.readFileSync("data/intents.json", "utf8")) as { text: string; expect: object }[];
    for (const i of intents.filter((x) => "asks_clarifying_question" in x.expect)) expect(isOrderRequest(i.text), i.text).toBe(false);
  });
});
