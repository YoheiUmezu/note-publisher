import sharp from "sharp";
import type { AiRunner } from "../../../worker/src/types";

export interface EyecatchImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

function decodeBase64(value: string): Uint8Array {
  const bytes = Buffer.from(value.replace(/^data:image\/[^;]+;base64,/u, ""), "base64");
  if (bytes.length === 0) throw new Error("Workers AI did not return image data");
  return bytes;
}

export function imageBytesFromAi(response: unknown): Uint8Array {
  if (typeof response === "object" && response !== null && "image" in response) {
    const image = response.image;
    if (typeof image === "string") return decodeBase64(image);
  }
  if (response instanceof ArrayBuffer) return new Uint8Array(response);
  if (ArrayBuffer.isView(response)) return new Uint8Array(response.buffer, response.byteOffset, response.byteLength);
  throw new Error("Workers AI did not return image data");
}

export async function toEyecatchJpeg(input: Uint8Array, width = 1024, height = 576): Promise<EyecatchImage> {
  const bytes = await sharp(input, { failOn: "none" })
    .resize(width, height, { fit: "cover", position: "centre" })
    .jpeg({ quality: 80 })
    .toBuffer();
  if (bytes.length > 1_000_000) throw new Error("Eyecatch exceeds 1MB");
  return { bytes: new Uint8Array(bytes), width, height };
}

export async function generateFluxEyecatch(
  ai: AiRunner,
  model: string,
  prompt: string,
  width = 1024,
  height = 576,
): Promise<{ image: EyecatchImage; attempts: number }> {
  let raw: Uint8Array | null = null;
  let lastError: unknown;
  let attempts = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    attempts = attempt + 1;
    try {
      const response = await ai.run(model, { prompt, steps: 4 });
      raw = imageBytesFromAi(response);
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!raw) {
    throw new Error(`Image generation failed to return an image after ${attempts} attempt(s): ${String(lastError)}`);
  }
  return { image: await toEyecatchJpeg(raw, width, height), attempts };
}
