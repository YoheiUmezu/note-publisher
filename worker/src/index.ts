import type { Env } from "./config";
import { runPipeline } from "./pipeline/orchestrator";

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true, service: "note-auto-publisher" });
    }
    return Response.json({ ok: false, error: "NOT_FOUND" }, { status: 404 });
  },

  scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext): void {
    context.waitUntil(runPipeline(env));
  },
} satisfies ExportedHandler<Env>;
