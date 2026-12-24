/** Stops a live run early instead of failing every task the same way. */
import type { LlmProvider } from "@/agent/provider";

/** One small real request: proves the key and model work and that the model can call a tool. */
export async function preflight(provider: LlmProvider): Promise<void> {
  const tools = [{ name: "ping", description: "Connectivity check.", parameters: { type: "object", properties: {} } }];
  for await (const e of provider.stream({ messages: [{ role: "user", content: "Call the ping tool now." }], tools })) {
    if (e.type === "tool_call") return;
  }
  throw new Error(`Model ${provider.model} answered without calling the test tool. Choose a model that supports tool calling.`);
}

/** Why the run should stop now, or null. Finished tasks are saved, so rerunning resumes. */
export function stopReason(reason: string, errorsInARow: number): string | null {
  if (/credentials|out of credit|error \(404\)/.test(reason)) return reason;
  return errorsInARow >= 3 ? `3 tasks in a row ended in errors. Last: ${reason}` : null;
}
