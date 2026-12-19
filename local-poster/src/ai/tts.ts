import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AiRunner } from "../../../worker/src/types";

/** Aura-2 accepts at most 2,000 characters per request; stay well below it. */
export const TTS_CHUNK_LIMIT = 1600;
const TTS_HARD_LIMIT = 2000;

export interface SpeechSource {
  title: string;
  lead: string;
  bodyMarkdown: string;
}

const STOP_HEADING = /^[ \t]*(?:#{1,6}[ \t]*(?:sources?[ \t]*:?|日本語版.*)|sources?[ \t]*:)[ \t]*$/imu;

function cutAtStopHeading(markdown: string): string {
  const match = STOP_HEADING.exec(markdown);
  return match ? markdown.slice(0, match.index) : markdown;
}

function cleanInline(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, "$1")
    .replace(/`+([^`]*)`+/gu, "$1")
    .replace(/(\*\*|__)(.*?)\1/gu, "$2")
    .replace(/(\*|_)(?=\S)(.*?\S)\1/gu, "$2")
    .replace(/[*_`]/gu, "")
    .replace(/[ \t]+/gu, " ")
    .trim();
}

function withPause(text: string): string {
  return /[.!?。！？:;…]$/u.test(text) ? text : `${text}.`;
}

/** Converts Markdown to plain text blocks; parenthesised kanji are kept as written. */
export function markdownToSpeech(markdown: string): string[] {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push(paragraph.join(" "));
    paragraph = [];
  };
  for (const raw of markdown.split(/\r?\n/u)) {
    const line = raw.trim();
    if (line === "" || /^([-*_])(?:[ \t]*\1){2,}$/u.test(line) || /^```/u.test(line)) {
      flush();
      continue;
    }
    const heading = /^#{1,6}[ \t]+(.*)$/u.exec(line);
    if (heading) {
      flush();
      const text = cleanInline(heading[1] ?? "");
      if (text) blocks.push(withPause(text));
      continue;
    }
    const text = cleanInline(line.replace(/^>+[ \t]*/u, "").replace(/^(?:[-*+]|\d+[.)])[ \t]+/u, ""));
    if (text === "") continue;
    if (/^(?:[-*+]|\d+[.)])[ \t]+/u.test(line)) {
      flush();
      blocks.push(withPause(text));
    } else {
      paragraph.push(text);
    }
  }
  flush();
  return blocks;
}

export function extractSpeechText(source: SpeechSource): string {
  const parts = [
    ...markdownToSpeech(source.title).map(withPause),
    ...markdownToSpeech(source.lead),
    ...markdownToSpeech(cutAtStopHeading(source.bodyMarkdown)),
  ];
  return parts.join("\n\n");
}

function splitLongSentence(sentence: string, limit: number): string[] {
  const pieces: string[] = [];
  let rest = sentence.trim();
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = Math.max(
      window.lastIndexOf(", "),
      window.lastIndexOf("; "),
      window.lastIndexOf("、"),
      window.lastIndexOf("，"),
    );
    if (cut >= 0) cut += 1;
    else cut = window.lastIndexOf(" ") + 1;
    if (cut <= 0) cut = limit;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

export function splitIntoChunks(text: string, limit = TTS_CHUNK_LIMIT): string[] {
  const safeLimit = Math.min(limit, TTS_HARD_LIMIT - 1);
  const units: Array<{ text: string; paragraphStart: boolean }> = [];
  for (const paragraph of text.split(/\n{2,}/u)) {
    const sentences = paragraph.trim().split(/(?<=[.!?。！？])\s+/u).filter((s) => s.length > 0);
    sentences.forEach((sentence, index) => {
      for (const piece of splitLongSentence(sentence, safeLimit)) {
        units.push({ text: piece, paragraphStart: index === 0 });
      }
    });
  }
  const chunks: string[] = [];
  let current = "";
  for (const unit of units) {
    const separator = current === "" ? "" : unit.paragraphStart ? "\n\n" : " ";
    if (current !== "" && current.length + separator.length + unit.text.length > safeLimit) {
      chunks.push(current);
      current = unit.text;
    } else {
      current += separator + unit.text;
    }
  }
  if (current !== "") chunks.push(current);
  return chunks;
}

function id3v2Length(bytes: Buffer): number {
  if (bytes.length < 10 || bytes.toString("latin1", 0, 3) !== "ID3") return 0;
  const size = ((bytes[6] ?? 0) & 0x7f) << 21 | ((bytes[7] ?? 0) & 0x7f) << 14
    | ((bytes[8] ?? 0) & 0x7f) << 7 | ((bytes[9] ?? 0) & 0x7f);
  const footer = ((bytes[5] ?? 0) & 0x10) !== 0 ? 10 : 0;
  return Math.min(bytes.length, 10 + size + footer);
}

function hasId3v1(bytes: Buffer): boolean {
  return bytes.length >= 128 && bytes.toString("latin1", bytes.length - 128, bytes.length - 125) === "TAG";
}

/** Joins MP3 chunks with Buffer only: drops ID3v2 after the first and ID3v1 before the last. */
export function concatMp3(chunks: Buffer[]): Buffer {
  const parts = chunks.map((chunk, index) => {
    let bytes = chunk;
    if (index > 0) bytes = bytes.subarray(id3v2Length(bytes));
    if (index < chunks.length - 1 && hasId3v1(bytes)) bytes = bytes.subarray(0, bytes.length - 128);
    return bytes;
  });
  return Buffer.concat(parts);
}

function audioBytes(result: unknown): Buffer {
  if (Buffer.isBuffer(result)) return result;
  if (result instanceof Uint8Array) return Buffer.from(result);
  if (result instanceof ArrayBuffer) return Buffer.from(result);
  if (typeof result === "string" && result.length > 0) return Buffer.from(result, "base64");
  if (typeof result === "object" && result !== null) {
    const audio = (result as { audio?: unknown }).audio;
    if (audio !== undefined && audio !== result) return audioBytes(audio);
  }
  throw new Error("TTS returned no audio");
}

export interface SynthesizeOptions {
  model: string;
  speaker: string;
  outputDir: string;
  article: SpeechSource;
  id: string;
  now: Date;
}

function safeSlug(id: string): string {
  const slug = id.toLowerCase().replace(/[^a-z0-9_-]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 64);
  return slug || "article";
}

function jstDate(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Speaks the English part of an article and saves one MP3. Returns the file path. */
export async function synthesizeArticleAudio(ai: AiRunner, options: SynthesizeOptions): Promise<string> {
  const text = extractSpeechText(options.article);
  const chunks = splitIntoChunks(text);
  if (chunks.length === 0) throw new Error("No English text to synthesize");
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const result = await ai.run(options.model, { text: chunk, speaker: options.speaker, encoding: "mp3" });
    const bytes = audioBytes(result);
    if (bytes.length === 0) throw new Error("TTS returned empty audio");
    buffers.push(bytes);
  }
  await mkdir(options.outputDir, { recursive: true });
  const base = `${jstDate(options.now)}_${safeSlug(options.id)}`;
  for (let attempt = 0; ; attempt += 1) {
    const path = join(options.outputDir, `${base}${attempt === 0 ? "" : `-${attempt}`}.mp3`);
    try {
      await writeFile(path, concatMp3(buffers), { flag: "wx", mode: 0o600 });
      return path;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 20) throw error;
    }
  }
}
