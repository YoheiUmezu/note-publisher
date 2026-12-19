import { describe, expect, it, vi } from "vitest";
import { createWorkersAi } from "../src/ai/workers-ai";

const token = "secret-token-should-not-leak";

describe("Workers AI client", () => {
  it("returns the result payload and keeps the token out of errors", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      success: false,
      errors: [{ message: "model unavailable" }],
    }), { status: 400, headers: { "content-type": "application/json" } }));
    const ai = createWorkersAi("account", token, fetchImpl);
    await expect(ai.run("@cf/black-forest-labs/flux-1-schnell", { prompt: "still life", steps: 4 })).rejects.toThrow(
      "Workers AI @cf/black-forest-labs/flux-1-schnell failed: model unavailable",
    );
    expect(String(await ai.run("@cf/meta/llama", {}).catch((error: unknown) => error))).not.toContain(token);
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.cloudflare.com/client/v4/accounts/account/ai/run/@cf/black-forest-labs/flux-1-schnell",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ authorization: `Bearer ${token}` }),
      }),
    );
  });

  it("unwraps a successful text result", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      success: true,
      result: { response: "Evening often ends with water.", usage: { prompt_tokens: 3, completion_tokens: 4 } },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const ai = createWorkersAi("account", token, fetchImpl);
    await expect(ai.run("model", { messages: [] })).resolves.toMatchObject({ response: "Evening often ends with water." });
  });

  it("wraps a binary image response", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(Uint8Array.from([1, 2, 3]), {
      status: 200,
      headers: { "content-type": "image/jpeg" },
    }));
    const ai = createWorkersAi("account", token, fetchImpl);
    await expect(ai.run("model", { prompt: "x", steps: 4 })).resolves.toEqual({ image: Buffer.from([1, 2, 3]).toString("base64") });
  });
});

describe("Workers AI audio", () => {
  it("wraps audio/mpeg and octet-stream responses", async () => {
    for (const type of ["audio/mpeg", "application/octet-stream"]) {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(Uint8Array.from([9, 8, 7]), {
        status: 200,
        headers: { "content-type": type },
      }));
      const ai = createWorkersAi("account", token, fetchImpl);
      await expect(ai.run("@cf/deepgram/aura-2-en", { text: "hi" })).resolves.toEqual({ audio: Buffer.from([9, 8, 7]).toString("base64") });
    }
  });

  it("throws a short error without the token on a failed audio response", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("x", {
      status: 500,
      headers: { "content-type": "audio/mpeg" },
    }));
    const ai = createWorkersAi("account", token, fetchImpl);
    const error = await ai.run("m", {}).catch((caught: unknown) => caught);
    expect(String(error)).toContain("failed: 500");
    expect(String(error)).not.toContain(token);
  });
});
