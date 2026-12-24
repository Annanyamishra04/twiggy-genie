import "server-only";
import { ProviderNotAvailableError, type ChatMessage, type LlmProvider, type ModelRequest, type ModelStreamEvent, type ToolCall } from "./provider";

const wire = (m: ChatMessage) => ({
  role: m.role,
  content: m.content,
  ...(m.toolCalls?.length && { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.arguments || "{}" } })) }),
  ...(m.toolCallId && { tool_call_id: m.toolCallId }),
  ...(m.providerState ? { reasoning_details: m.providerState } : {}),
});

export class OpenRouterProvider implements LlmProvider {
  readonly name = "openrouter";
  constructor(private readonly apiKey: string, readonly model: string, private readonly fetcher: typeof fetch = fetch, private readonly timeoutMs = 60_000) {}

  async *stream({ messages, tools, signal }: ModelRequest): AsyncIterable<ModelStreamEvent> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const fail = (message: string) => new ProviderNotAvailableError(message);
    try {
      const res = await this.fetcher("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model: this.model, stream: true, usage: { include: true }, messages: messages.map(wire), tools: tools.map((t) => ({ type: "function", function: t })) }),
      });
      if (res.status === 429) throw fail("The AI service is rate limited. Wait a minute and try again.");
      if (res.status === 401 || res.status === 403) throw fail("The AI service rejected the server's credentials.");
      if (res.status === 402) throw fail("The AI service account is out of credit.");
      if (!res.ok || !res.body) {
        // Server log only: says why (unknown model, unsupported tools). The key is never part of it.
        console.error(`OpenRouter ${res.status}: ${(await res.text().catch(() => "")).slice(0, 500)}`);
        throw fail(`The AI service returned an error (${res.status}).`);
      }

      const calls: ToolCall[] = [];
      const reasoning: unknown[] = [];
      let buffer = "";
      let finish: string | undefined;
      let usage: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | undefined;
      const decoder = new TextDecoder();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          const json = JSON.parse(data);
          if (json.error) throw fail("The AI service failed while replying.");
          usage = json.usage ?? usage;
          const choice = json.choices?.[0];
          if (!choice) continue;
          if (choice.delta?.content) yield { type: "text", delta: choice.delta.content };
          reasoning.push(...(choice.delta?.reasoning_details ?? []));
          for (const part of choice.delta?.tool_calls ?? []) {
            const call = (calls[part.index ?? 0] ??= { id: "", name: "", arguments: "" });
            call.id ||= part.id ?? "";
            call.name ||= part.function?.name ?? "";
            call.arguments += part.function?.arguments ?? "";
          }
          finish = choice.finish_reason ?? finish;
        }
      }
      // A cut-off stream must not run half-written tool calls.
      if (!finish || finish === "error" || finish === "length") throw fail("The AI reply was incomplete. Try again.");
      if (reasoning.length) yield { type: "provider_state", state: reasoning };
      for (const call of calls.filter(Boolean)) {
        if (!call.id || !call.name) throw fail("The AI service sent an invalid tool call.");
        yield { type: "tool_call", call };
      }
      yield { type: "done", finishReason: calls.length ? "tool_calls" : "stop", ...(usage && { usage: { promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens, cost: usage.cost } }) };
    } catch (err) {
      if (err instanceof ProviderNotAvailableError) throw err;
      throw fail(timeout.aborted ? "The AI service timed out." : "Could not get a valid reply from the AI service.");
    }
  }
}
