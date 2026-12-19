import type { AiRunner } from "../../../worker/src/types";

interface WorkersAiError {
  message?: string;
}

interface WorkersAiPayload {
  success?: boolean;
  result?: unknown;
  errors?: WorkersAiError[];
}

export function createWorkersAi(
  accountId: string,
  apiToken: string,
  fetchImpl: typeof fetch = fetch,
): AiRunner {
  if (!accountId || !apiToken) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required");
  }
  return {
    async run(model, options) {
      const response = await fetchImpl(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(options),
        },
      );
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.startsWith("image/")) {
        if (!response.ok) throw new Error(`Workers AI ${model} failed: ${response.status}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { image: Buffer.from(bytes).toString("base64") };
      }
      if (contentType.startsWith("audio/") || contentType.startsWith("application/octet-stream")) {
        if (!response.ok) throw new Error(`Workers AI ${model} failed: ${response.status}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { audio: Buffer.from(bytes).toString("base64") };
      }
      const payload = await response.json() as WorkersAiPayload;
      if (!response.ok || payload.success === false) {
        const message = payload.errors?.map((error) => error.message).filter(Boolean).join("; ")
          || response.statusText
          || "request failed";
        throw new Error(`Workers AI ${model} failed: ${message}`);
      }
      return payload.result ?? payload;
    },
  };
}
