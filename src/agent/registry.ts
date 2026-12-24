import type { AiProviderName } from "@/config/env";
import { OpenRouterProvider } from "./openrouter";
import { ProviderNotAvailableError, type LlmProvider, type ModelStreamEvent } from "./provider";

/** Used when AI_PROVIDER=none. Streaming fails with a plain message so the UI can say so. */
class DisabledProvider implements LlmProvider {
  readonly name = "none";
  readonly model = undefined;
  async *stream(): AsyncIterable<ModelStreamEvent> {
    throw new ProviderNotAvailableError("No AI provider is configured. Set AI_PROVIDER in the environment.");
  }
}

export function createProvider(name: AiProviderName, config: { apiKey?: string; model?: string } = {}): LlmProvider {
  switch (name) {
    case "none":
      return new DisabledProvider();
    case "openrouter":
      if (!config.apiKey || !config.model) throw new ProviderNotAvailableError("Set OPENROUTER_API_KEY and OPENROUTER_MODEL.");
      return new OpenRouterProvider(config.apiKey, config.model);
    case "gemini":
      throw new ProviderNotAvailableError(`The ${name} provider is not implemented yet (planned for Phase 4).`);
    default: {
      const exhaustive: never = name;
      throw new ProviderNotAvailableError(`Unknown provider ${String(exhaustive)}`);
    }
  }
}
