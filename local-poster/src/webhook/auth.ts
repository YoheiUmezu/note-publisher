import { timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";

export function webhookAuth(secret: string): MiddlewareHandler {
  const expected = Buffer.from(secret);
  return async (context, next) => {
    const provided = Buffer.from(context.req.header("X-Webhook-Secret") ?? "");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return context.json({ ok: false, error: "UNAUTHORIZED" }, 401);
    }
    await next();
  };
}
