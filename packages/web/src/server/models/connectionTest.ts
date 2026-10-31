import type { Api, Model, Models } from "@earendil-works/pi-ai";

import type { ModelConnectionTestDto } from "@/definitions/modelConnection.defn";
import { errorText, redact } from "@/server/models/errorText";

const TEST_PROMPT = "Reply with the word OK.";
const TEST_TIMEOUT_MS = 60_000;

export async function runConnectionTest(
  models: Models,
  model: Model<Api>,
  secrets: () => Promise<readonly string[]>,
): Promise<ModelConnectionTestDto> {
  const started = Date.now();
  const failed = async (error: unknown): Promise<ModelConnectionTestDto> => ({
    ok: false,
    model: model.name,
    reason: "failed",
    detail: redact(errorText(error), await secrets()),
  });
  try {
    const message = await models.completeSimple(
      model,
      {
        messages: [{ role: "user", content: TEST_PROMPT, timestamp: started }],
      },
      { maxRetries: 0, signal: AbortSignal.timeout(TEST_TIMEOUT_MS) },
    );
    if (message.stopReason === "error" || message.stopReason === "aborted") {
      return await failed(message.errorMessage ?? message.stopReason);
    }
    return { ok: true, model: model.name, durationMs: Date.now() - started };
  } catch (error) {
    return await failed(error);
  }
}
