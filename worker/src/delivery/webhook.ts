import type { Env } from "../config";
import { notify } from "../pipeline/notify";
import type { ArticleDeliveryPayload, GeneratedArticle, ImageAsset } from "../types";

const MAX_PAYLOAD_BYTES = 1_000_000;
const BACKOFF_MS = [10_000, 60_000] as const;

export interface WebhookDependencies {
  fetchImpl?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
}

export function createPayload(article: GeneratedArticle, image: ImageAsset): ArticleDeliveryPayload {
  return {
    version: "1",
    article: article.article,
    image,
    meta: article.meta,
  };
}

export function serializePayload(payload: ArticleDeliveryPayload): string {
  const body = JSON.stringify(payload);
  if (new TextEncoder().encode(body).length > MAX_PAYLOAD_BYTES) {
    throw new Error("Webhook payload exceeds 1MB");
  }
  return body;
}

export async function deliverArticle(
  env: Env,
  article: GeneratedArticle,
  image: ImageAsset,
  dependencies: WebhookDependencies = {},
): Promise<void> {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const sleep = dependencies.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const payload = createPayload(article, image);
  const body = serializePayload(payload);
  let lastError = "Unknown delivery error";

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchImpl(env.LOCAL_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Secret": env.LOCAL_WEBHOOK_SECRET,
          "X-Article-Id": article.id,
        },
        body,
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 200) return;
      lastError = `HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt < 2) await sleep(BACKOFF_MS[attempt] ?? 60_000);
  }

  await env.KV.put(`dl:${article.id}`, JSON.stringify({ id: article.id, payload, error: lastError }));
  await notify(env, {
    code: "DEAD_LETTER_CREATED",
    level: "critical",
    articleId: article.id,
    reason: lastError,
    nextAction: "Check the local server and inspect the dl:* entry in Workers KV before manual redelivery.",
  });
  throw new Error(`Webhook delivery failed; created dl:${article.id}: ${lastError}`);
}
