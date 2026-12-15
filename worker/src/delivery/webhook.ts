import type { Env } from "../config";
import { notify } from "../pipeline/notify";
import type { ArticleDeliveryPayload, GeneratedArticle, ImageAsset } from "../types";

const MAX_PAYLOAD_BYTES = 1_000_000;
const BACKOFF_MS = [10_000, 60_000] as const;

export interface WebhookDependencies {
  fetchImpl?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
}

export interface DeadLetter {
  version: "1";
  id: string;
  createdAt: string;
  r2Key: string;
  payload: ArticleDeliveryPayload;
  error: string;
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

export function redactUrls(value: string): string {
  return value.replace(/https?:\/\/[^\s"'<>]+/giu, (candidate) => {
    try {
      const url = new URL(candidate);
      return `${url.origin}${url.pathname}`;
    } catch {
      return "[redacted-url]";
    }
  });
}

export async function deliverPayload(
  env: Env,
  articleId: string,
  payload: ArticleDeliveryPayload,
  dependencies: WebhookDependencies = {},
): Promise<void> {
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const sleep = dependencies.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const body = serializePayload(payload);
  let lastError = "Unknown delivery error";

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchImpl(env.LOCAL_WEBHOOK_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Secret": env.LOCAL_WEBHOOK_SECRET,
          "X-Article-Id": articleId,
        },
        body,
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 200) return;
      lastError = redactUrls(`HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
    } catch (error) {
      lastError = redactUrls(error instanceof Error ? error.message : String(error));
    }
    if (attempt < 2) await sleep(BACKOFF_MS[attempt] ?? 60_000);
  }

  const deadLetter: DeadLetter = {
    version: "1",
    id: articleId,
    createdAt: new Date().toISOString(),
    r2Key: payload.image.r2Key,
    payload,
    error: lastError,
  };
  await env.KV.put(`dl:${articleId}`, JSON.stringify(deadLetter));
  await notify(env, {
    code: "DEAD_LETTER_CREATED",
    level: "critical",
    articleId,
    reason: lastError,
    nextAction: "Check the local server and inspect the dl:* entry in Workers KV before manual redelivery.",
  });
  throw new Error(`Webhook delivery failed; created dl:${articleId}: ${lastError}`);
}

export async function deliverArticle(
  env: Env,
  article: GeneratedArticle,
  image: ImageAsset,
  dependencies: WebhookDependencies = {},
): Promise<void> {
  await deliverPayload(env, article.id, createPayload(article, image), dependencies);
}
