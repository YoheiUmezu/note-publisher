import { beforeEach, describe, expect, it, vi } from "vitest";
import { compressJpeg, generateImage } from "../src/generator/image";

const photon = vi.hoisted(() => ({
  sizes: [] as number[],
  resize: vi.fn(),
  crop: vi.fn(),
  newImage: vi.fn(),
}));

vi.mock("@cf-wasm/photon/workerd", () => ({
  PhotonImage: { new_from_byteslice: photon.newImage },
  SamplingFilter: { Lanczos3: 1 },
  resize: photon.resize,
  crop: photon.crop,
}));

beforeEach(() => {
  photon.sizes = [];
  photon.resize.mockReset();
  photon.resize.mockImplementation(() => {
    const size = photon.sizes.shift() ?? 1000;
    return {
      get_bytes_jpeg: vi.fn(() => new Uint8Array(size)),
      free: vi.fn(),
    };
  });
  photon.crop.mockReset();
  photon.crop.mockReturnValue({ free: vi.fn() });
  photon.newImage.mockReset();
  photon.newImage.mockReturnValue({ free: vi.fn(), get_width: () => 1024, get_height: () => 1024 });
});

describe("image generation", () => {
  it("stops at JPEG quality 80 when the target is met", () => {
    photon.sizes = [250_000];
    const image = compressJpeg(new Uint8Array([1, 2, 3]));
    expect(image).toMatchObject({ width: 1024, height: 576, bytes: image.bytes });
    expect(image.bytes).toHaveLength(250_000);
    expect(photon.resize).toHaveBeenCalledTimes(1);
    expect(photon.crop).toHaveBeenCalledWith(expect.anything(), 0, 224, 1024, 800);
  });

  it("uses quality 70 and 960x540 as fallback stages", () => {
    photon.sizes = [400_000, 350_000, 299_000];
    const image = compressJpeg(new Uint8Array([1, 2, 3]));
    expect(image.width).toBe(960);
    expect(image.height).toBe(540);
    expect(photon.resize).toHaveBeenCalledTimes(3);
    const qualities = photon.resize.mock.results.map((result) => result.value.get_bytes_jpeg.mock.calls[0]?.[0]);
    expect(qualities).toEqual([80, 70, 70]);
  });

  it("retries once only when the FLUX call fails to return an image", async () => {
    const run = vi.fn()
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValueOnce({ image: btoa("image") });
    photon.sizes = [1000];
    const result = await generateImage({ run }, "model", "prompt");
    expect(result.attempts).toBe(2);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0]?.[1]).toEqual({ prompt: "prompt", steps: 4 });
  });

  it("stops after two image acquisition failures", async () => {
    const run = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(generateImage({ run }, "model", "prompt")).rejects.toThrow("after 2 attempt");
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not regenerate after a successful response when conversion fails", async () => {
    const run = vi.fn().mockResolvedValue({ image: btoa("image") });
    photon.newImage.mockImplementation(() => { throw new Error("bad image"); });
    await expect(generateImage({ run }, "model", "prompt")).rejects.toThrow("bad image");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
