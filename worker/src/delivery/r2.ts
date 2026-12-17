import { AwsClient } from "aws4fetch";
import type { Env } from "../config";
import type { GeneratedImage } from "../generator/image";
import type { ImageAsset } from "../types";

export const IMAGE_TOKEN_TTL_SECONDS = 3600;

export function imageKey(articleId: string, generatedAt: string): string {
  const [year, month, day] = generatedAt.slice(0, 10).split("-");
  return `images/${year}/${month}/${day}/${articleId}.jpg`;
}

async function imageToken(env: Env, key: string, expires: number): Promise<string> {
  const secret = env.IMAGE_SIGNING_SECRET ?? env.MANUAL_RUN_SECRET ?? "";
  if (!secret) throw new Error("Image signing secret is not configured");
  const keyBytes = new TextEncoder().encode(key);
  const secretBytes = new TextEncoder().encode(secret);
  const expiresBytes = new TextEncoder().encode(String(expires));
  const message = new Uint8Array([...secretBytes, ...keyBytes, ...expiresBytes]);
  const signature = await crypto.subtle.digest("SHA-256", message);
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createSignedImageUrl(env: Env, key: string, now = Date.now()): Promise<string> {
  const expires = Math.floor(now / 1000) + IMAGE_TOKEN_TTL_SECONDS;
  const token = await imageToken(env, key, expires);
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  const base = (env.PUBLIC_BASE_URL ?? "https://note-auto-publisher.yoheiumezu.workers.dev").replace(/\/$/u, "");
  return `${base}/images/${encodedKey}?expires=${expires}&token=${token}`;
}

export async function verifySignedImageUrl(env: Env, key: string, expiresParam: string | null, token: string | null, now = Date.now()): Promise<boolean> {
  const expires = Number(expiresParam);
  if (!Number.isInteger(expires) || expires < Math.floor(now / 1000) || !token) return false;
  const expected = await imageToken(env, key, expires);
  if (expected.length !== token.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ token.charCodeAt(index);
  }
  return difference === 0;
}

/** S3-presigned URL when R2 API credentials exist; otherwise a short-lived Worker-signed URL. */
export async function createPresignedGetUrl(env: Env, key: string): Promise<string> {
  if (!env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) {
    return createSignedImageUrl(env, key);
  }
  const client = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET_NAME}/${encodedKey}`);
  url.searchParams.set("X-Amz-Expires", String(IMAGE_TOKEN_TTL_SECONDS));
  url.searchParams.set("x-id", "GetObject");
  const request = await client.sign(url, { method: "GET", aws: { signQuery: true } });
  return request.url;
}

export async function uploadImage(
  env: Env,
  articleId: string,
  generatedAt: string,
  image: GeneratedImage,
): Promise<ImageAsset> {
  const r2Key = imageKey(articleId, generatedAt);
  await env.R2.put(r2Key, image.bytes, {
    httpMetadata: { contentType: "image/jpeg" },
    customMetadata: { articleId },
  });
  return {
    r2Key,
    url: await createPresignedGetUrl(env, r2Key),
    width: image.width,
    height: image.height,
    bytes: image.bytes.length,
  };
}
