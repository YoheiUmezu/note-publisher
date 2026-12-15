import type { Env } from "../config";
import { createPresignedGetUrl } from "./r2";
import { deliverPayload } from "./webhook";
import type { DeadLetter, WebhookDependencies } from "./webhook";

export async function redeliverDeadLetter(
  env: Env,
  articleId: string,
  dependencies: WebhookDependencies = {},
): Promise<void> {
  if (env.DRY_RUN === "true") throw new Error("Redelivery is disabled during DRY_RUN");
  const key = `dl:${articleId}`;
  const deadLetter = await env.KV.get<DeadLetter>(key, "json");
  if (!deadLetter || deadLetter.id !== articleId || deadLetter.r2Key !== deadLetter.payload.image.r2Key) {
    throw new Error("Dead letter not found or invalid");
  }
  const object = await env.R2.head(deadLetter.r2Key);
  if (!object) throw new Error("R2 object for dead letter is missing");
  const url = await createPresignedGetUrl(env, deadLetter.r2Key);
  const payload = {
    ...deadLetter.payload,
    image: { ...deadLetter.payload.image, url },
  };
  await deliverPayload(env, articleId, payload, dependencies);
  await env.KV.delete(key);
}
