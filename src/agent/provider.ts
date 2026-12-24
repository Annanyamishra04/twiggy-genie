/**
 * Provider-neutral model interface. Phase 1 defines the contract only; no provider is called.
 * Concrete providers (OpenRouter first, Gemini kept until OpenRouter is verified) arrive in Phase 4.
 *
 * The shapes are chosen for the tool loop in the architecture plan: streamed text, tool calls
 * assembled by the provider adapter, and an opaque `providerState` that must be sent back unchanged
 * on the next turn (for example OpenRouter `reasoning_details`, which Gemini 3 needs for tool calls).
 */

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ToolCall {
  id: string;
  name: string;
  /** JSON text exactly as produced by the model. Parsed and validated by the server, never trusted. */
  arguments: string;
}

export interface ChatMessage {
  role: ChatRole;
  content: string | null;
  toolCalls?: ToolCall[];
  /** Set on role "tool" messages. */
  toolCallId?: string;
  /** Opaque provider data to echo back unchanged. */
  providerState?: unknown;
}

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema for the tool input. */
  parameters: Record<string, unknown>;
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  /** As reported by the provider (OpenRouter: USD credits). Never estimated here. */
  cost?: number;
}

export type ModelStreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "provider_state"; state: unknown }
  | { type: "done"; finishReason: "stop" | "tool_calls" | "length" | "content_filter" | "error"; usage?: TokenUsage }
  | { type: "error"; message: string };

export interface ModelRequest {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  signal?: AbortSignal;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string | undefined;
  stream(request: ModelRequest): AsyncIterable<ModelStreamEvent>;
}

export class ProviderNotAvailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderNotAvailableError";
  }
}
