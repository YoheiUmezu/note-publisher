import { PhotonImage, resize, SamplingFilter } from "@cf-wasm/photon/workerd";
import type { AiRunner } from "../types";

const TARGET_BYTES = 300_000;
const MAX_INPUT_BYTES = 20_000_000;

export interface GeneratedImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface GeneratedImageResult {
  image: GeneratedImage;
  attempts: number;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  if (bytes.length > MAX_INPUT_BYTES) throw new Error("Generated image exceeds 20MB input limit");
  return bytes;
}

function imageResponseBytes(response: unknown): Uint8Array {
  if (typeof response === "object" && response !== null && "image" in response) {
    const image = response.image;
    if (typeof image === "string") return decodeBase64(image.replace(/^data:image\/[^;]+;base64,/u, ""));
  }
  if (response instanceof ArrayBuffer) return new Uint8Array(response);
  if (ArrayBuffer.isView(response)) return new Uint8Array(response.buffer, response.byteOffset, response.byteLength);
  throw new Error("Workers AI did not return image data");
}

export function compressJpeg(input: Uint8Array, width = 1024, height = 576): GeneratedImage {
  const source = PhotonImage.new_from_byteslice(input);
  try {
    const stages = [
      { width, height, quality: 80 },
      { width, height, quality: 70 },
      { width: 960, height: 540, quality: 70 },
    ];
    let last: GeneratedImage | null = null;
    for (const stage of stages) {
      const output = resize(source, stage.width, stage.height, SamplingFilter.Lanczos3);
      try {
        const bytes = output.get_bytes_jpeg(stage.quality);
        last = { bytes, width: stage.width, height: stage.height };
        if (bytes.length <= TARGET_BYTES) return last;
      } finally {
        output.free();
      }
    }
    if (!last) throw new Error("Image compression failed");
    return last;
  } finally {
    source.free();
  }
}

export async function generateImage(
  ai: AiRunner,
  model: string,
  prompt: string,
  width = 1024,
  height = 576,
): Promise<GeneratedImageResult> {
  let bytes: Uint8Array | null = null;
  let lastError: unknown;
  let attempts = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    attempts = attempt + 1;
    try {
      const response = await ai.run(model, { prompt, width, height, steps: 4 });
      bytes = imageResponseBytes(response);
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!bytes) throw new Error(`Image generation failed to return an image after ${attempts} attempt(s): ${String(lastError)}`);
  return { image: compressJpeg(bytes, width, height), attempts };
}
