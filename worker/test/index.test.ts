import { describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import type { Env } from "../src/config";
import { validArticle } from "./fixtures";

const mocks = vi.hoisted(() => ({ redeliver: vi.fn() }));
vi.mock("../src/delivery/redeliver", () => ({ redeliverDeadLetter: mocks.redeliver }));
vi.mock("../src/pipeline/orchestrator", () => ({ runPipeline: vi.fn() }));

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

describe("manual redelivery route", () => {
  it("rejects unauthenticated requests before redelivery", async () => {
    mocks.redeliver.mockReset();
    const response = await worker.fetch(request("wrong"), { REDELIVERY_SECRET: "expected" } as unknown as Env);
    expect(response.status).toBe(401);
    expect(mocks.redeliver).not.toHaveBeenCalled();
  });

  it("allows only an explicit authenticated redelivery", async () => {
    mocks.redeliver.mockReset();
    mocks.redeliver.mockResolvedValue(undefined);
    const env = { REDELIVERY_SECRET: "expected" } as unknown as Env;
    const response = await worker.fetch(request("expected"), env);
    expect(response.status).toBe(200);
    expect(mocks.redeliver).toHaveBeenCalledWith(env, validArticle.id);
  });
});
