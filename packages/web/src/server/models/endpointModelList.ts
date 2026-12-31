import * as z from "zod";

import {
  ENDPOINT_MODEL_ID_MAX_LENGTH,
  type EndpointModelListDto,
} from "@/definitions/modelConnection.defn";
import { readLimitedBody } from "@/lib/readLimitedBody";
import { errorText } from "@/server/models/errorText";

const MODEL_LIST_TIMEOUT_MS = 10_000;
const MODEL_LIST_MAX_BYTES = 1024 * 1024;
const MODEL_LIST_MAX_IDS = 1000;

const ModelList = z.object({ data: z.array(z.unknown()) });
const ModelListItem = z.object({
  id: z.string().trim().min(1).max(ENDPOINT_MODEL_ID_MAX_LENGTH),
});

export async function fetchEndpointModelIds(
  baseUrl: string,
  key: string | undefined,
): Promise<EndpointModelListDto> {
  let bytes: Uint8Array | undefined;
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: {
        accept: "application/json",
        ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
      },
      redirect: "error",
      signal: AbortSignal.timeout(MODEL_LIST_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return {
        ok: false,
        reason: "httpStatus",
        detail: String(response.status),
      };
    }
    bytes = await readLimitedBody(response.body, MODEL_LIST_MAX_BYTES);
  } catch (error) {
    return isTimeout(error)
      ? { ok: false, reason: "timeout", detail: null }
      : { ok: false, reason: "unreachable", detail: errorText(error) };
  }
  if (bytes === undefined) {
    return { ok: false, reason: "tooLarge", detail: null };
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false, reason: "invalid", detail: null };
  }
  const list = ModelList.safeParse(body);
  if (!list.success) {
    return { ok: false, reason: "invalid", detail: null };
  }
  const ids = new Set<string>();
  for (const item of list.data.data) {
    const entry = ModelListItem.safeParse(item);
    if (entry.success) ids.add(entry.data.id);
    if (ids.size >= MODEL_LIST_MAX_IDS) break;
  }
  return { ok: true, ids: [...ids].sort((a, b) => a.localeCompare(b)) };
}

function isTimeout(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "TimeoutError"
  );
}
