import { Hono } from "hono";
import { z } from "zod";
import type { AppConfig } from "../config";
import { notify } from "../notify/notify";
import { enqueueArticle, saveDownloadedImage } from "../queue/store";
import { articleWebhookSchema } from "./article.schema";
import { webhookAuth } from "./auth";

const articleIdSchema = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u);

export class ImageDownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageDownloadError";
  }
}

interface RouteDependencies {
  fetchImpl?: typeof fetch;
  receivedAt?: () => string;
}

async function downloadImage(
  dataDir: string,
  id: string,
  image: { url: string; bytes: number },
  fetchImpl: typeof fetch,
): Promise<void> {
  let response: Response;
  try {
    response = await fetchImpl(image.url, { signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    throw new ImageDownloadError(`Image request failed: ${String(error)}`);
  }
  if (!response.ok) throw new ImageDownloadError(`Image request returned HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > 1_000_000) throw new ImageDownloadError("Image exceeds 1MB");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 1_000_000) throw new ImageDownloadError("Image exceeds 1MB");
  if (bytes.length !== image.bytes) throw new ImageDownloadError("Image byte count does not match metadata");
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new ImageDownloadError("Downloaded file is not a JPEG");
  }
  await saveDownloadedImage(dataDir, id, bytes);
}

export function createApp(config: AppConfig, dependencies: RouteDependencies = {}) {
  const app = new Hono();
  const fetchImpl = dependencies.fetchImpl ?? fetch;

  app.get("/health", (context) => context.json({ ok: true }));
  app.post("/api/v1/articles", webhookAuth(config.webhookSharedSecret), async (context) => {
    const idResult = articleIdSchema.safeParse(context.req.header("X-Article-Id"));
    const json = await context.req.json().catch(() => null);
    const result = articleWebhookSchema.safeParse(json);
    if (!idResult.success || !result.success) {
      return context.json({
        ok: false,
        error: "VALIDATION",
        issues: [
          ...(idResult.success ? [] : idResult.error.issues),
          ...(result.success ? [] : result.error.issues),
        ].map((issue) => ({ path: issue.path, code: issue.code, message: issue.message })),
      }, 400);
    }

    try {
      await downloadImage(config.dataDir, idResult.data, result.data.image, fetchImpl);
    } catch (error) {
      if (error instanceof ImageDownloadError) {
        return context.json({ ok: false, error: "IMAGE_DOWNLOAD" }, 502);
      }
      throw error;
    }

    const entry = await enqueueArticle(
      config.dataDir,
      idResult.data,
      result.data,
      dependencies.receivedAt?.(),
    );
    void notify(config.notifyWebhookUrl, {
      code: "ARTICLE_RECEIVED",
      level: "info",
      articleId: entry.id,
      reason: entry.article.title,
      nextAction: "Run npm run post or wait for the hourly launchd job.",
    });
    return context.json({ ok: true, queuedAs: entry.id }, 200);
  });

  app.onError((error, context) => {
    console.error("Webhook request failed", error);
    return context.json({ ok: false, error: "INTERNAL_ERROR" }, 500);
  });
  return app;
}
