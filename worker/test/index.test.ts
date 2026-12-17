import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/config";
import { validArticle } from "./fixtures";

const mocks = vi.hoisted(() => ({ redeliver: vi.fn(), runPipeline: vi.fn() }));
vi.mock("../src/delivery/redeliver", () => ({ redeliverDeadLetter: mocks.redeliver }));
vi.mock("../src/pipeline/orchestrator", () => ({ runPipeline: mocks.runPipeline }));

function request(secret?: string) {
  return new Request("https://worker.example.com/admin/redeliver", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(secret ? { "X-Redeliver-Secret": secret } : {}),
    },
    body: JSON.stringify({ id: validArticle.id }),
  });
}

function runRequest(secret?: string) {
  return new Request("https://worker.example.com/admin/run", {
    method: "POST",
    headers: secret ? { "X-Run-Secret": secret } : {},
  });
}

function executionContext(): ExecutionContext & { waited: Promise<unknown>[] } {
  const waited: Promise<unknown>[] = [];
  return {
    waited,
    waitUntil: (promise: Promise<unknown>) => { waited.push(promise); },
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext & { waited: Promise<unknown>[] };
}

describe("manual redelivery route", () => {
  it("rejects unauthenticated requests before redelivery", async () => {
    mocks.redeliver.mockReset();
    const response = await worker.fetch(request("wrong"), { REDELIVERY_SECRET: "expected" } as unknown as Env, executionContext());
    expect(response.status).toBe(401);
    expect(mocks.redeliver).not.toHaveBeenCalled();
  });

  it("allows only an explicit authenticated redelivery", async () => {
    mocks.redeliver.mockReset();
    mocks.redeliver.mockResolvedValue(undefined);
    const env = { REDELIVERY_SECRET: "expected" } as unknown as Env;
    const response = await worker.fetch(request("expected"), env, executionContext());
    expect(response.status).toBe(200);
    expect(mocks.redeliver).toHaveBeenCalledWith(env, validArticle.id);
  });
});

describe("manual run route", () => {
  it("rejects unauthenticated requests before running the pipeline", async () => {
    mocks.runPipeline.mockReset();
    const response = await worker.fetch(runRequest("wrong"), { MANUAL_RUN_SECRET: "expected" } as unknown as Env, executionContext());
    expect(response.status).toBe(401);
    expect(mocks.runPipeline).not.toHaveBeenCalled();
  });

  it("accepts an authenticated manual run and schedules the pipeline", async () => {
    mocks.runPipeline.mockReset();
    mocks.runPipeline.mockResolvedValue({ status: "posted" });
    const env = { MANUAL_RUN_SECRET: "expected" } as unknown as Env;
    const context = executionContext();
    const response = await worker.fetch(runRequest("expected"), env, context);
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ ok: true, accepted: true });
    expect(mocks.runPipeline).toHaveBeenCalledWith(env);
    expect(context.waited).toHaveLength(1);
  });
});
