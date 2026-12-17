import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { generateFluxEyecatch, imageBytesFromAi, toEyecatchJpeg } from "../src/ai/eyecatch";

const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("FLUX eyecatch", () => {
  it("crops a generated image to a 1024x576 jpeg", async () => {
    const source = await sharp({
      create: { width: 1200, height: 400, channels: 3, background: { r: 240, g: 236, b: 228 } },
    }).png().toBuffer();
    const image = await toEyecatchJpeg(source);
    expect(image.width).toBe(1024);
    expect(image.height).toBe(576);
    expect(image.bytes[0]).toBe(0xff);
    expect(image.bytes[1]).toBe(0xd8);
    const meta = await sharp(image.bytes).metadata();
    expect(meta.width).toBe(1024);
    expect(meta.height).toBe(576);
    expect(meta.format).toBe("jpeg");
  });

  it("calls FLUX with the fixed prompt and steps, and retries only a missing image", async () => {
    const jpeg = await sharp(pixel).jpeg().toBuffer();
    const run = vi.fn()
      .mockRejectedValueOnce(new Error("empty"))
      .mockResolvedValueOnce({ image: jpeg.toString("base64") });
    const result = await generateFluxEyecatch({ run }, "@cf/black-forest-labs/flux-1-schnell", "quiet still life");
    expect(result.attempts).toBe(2);
    expect(run).toHaveBeenNthCalledWith(1, "@cf/black-forest-labs/flux-1-schnell", { prompt: "quiet still life", steps: 4 });
    expect(imageBytesFromAi({ image: jpeg.toString("base64") }).byteLength).toBeGreaterThan(0);
    expect(result.image.bytes[0]).toBe(0xff);
  });

  it("does not call FLUX again after an image has been returned", async () => {
    const run = vi.fn().mockResolvedValue({ image: Buffer.from("not-an-image").toString("base64") });
    await expect(generateFluxEyecatch({ run }, "@cf/black-forest-labs/flux-1-schnell", "quiet still life")).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
