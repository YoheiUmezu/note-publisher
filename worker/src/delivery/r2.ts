import { AwsClient } from "aws4fetch";
import type { Env } from "../config";
import type { GeneratedImage } from "../generator/image";
import type { ImageAsset } from "../types";

export function imageKey(articleId: string, generatedAt: string): string {
  const [year, month, day] = generatedAt.slice(0, 10).split("-");
  return `images/${year}/${month}/${day}/${articleId}.jpg`;
}

export async function createPresignedGetUrl(env: Env, key: string): Promise<string> {
  const client = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET_NAME}/${encodedKey}`);
  url.searchParams.set("X-Amz-Expires", "3600");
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
