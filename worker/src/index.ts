import type { Env } from "./config";
import { redeliverDeadLetter } from "./delivery/redeliver";
import { runPipeline } from "./pipeline/orchestrator";
import { ULID_PATTERN } from "./generator/schema";

async function secretsEqual(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) return false;
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(provided)),
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(expected)),
  ]);
  const leftBytes = new Uint8Array(left);
  const rightBytes = new Uint8Array(right);
  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0);
  }
  return difference === 0;
}

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true, service: "note-auto-publisher" });
    }
    if (request.method === "POST" && url.pathname === "/admin/run") {
      const authorized = await secretsEqual(request.headers.get("X-Run-Secret") ?? "", env.MANUAL_RUN_SECRET ?? "");
      if (!authorized) return Response.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
      context.waitUntil(runPipeline(env));
      return Response.json({ ok: true, accepted: true }, { status: 202 });
    }
    if (request.method === "POST" && url.pathname === "/admin/redeliver") {
      const authorized = await secretsEqual(request.headers.get("X-Redeliver-Secret") ?? "", env.REDELIVERY_SECRET ?? "");
      if (!authorized) return Response.json({ ok: false, error: "UNAUTHORIZED" }, { status: 401 });
      const body = await request.json().catch(() => null) as { id?: unknown } | null;
      if (typeof body?.id !== "string" || !ULID_PATTERN.test(body.id)) {
        return Response.json({ ok: false, error: "VALIDATION" }, { status: 400 });
      }
      try {
        await redeliverDeadLetter(env, body.id);
        return Response.json({ ok: true, articleId: body.id });
      } catch {
        return Response.json({ ok: false, error: "REDELIVERY_FAILED" }, { status: 500 });
      }
    }
    return Response.json({ ok: false, error: "NOT_FOUND" }, { status: 404 });
  },

  scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext): void {
    context.waitUntil(runPipeline(env));
  },
} satisfies ExportedHandler<Env>;
