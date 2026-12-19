import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ulid } from "ulid";
import { generateArticleFromBrief } from "../../../worker/src/generator/from-brief";
import type { ContentBrief } from "../../../worker/src/generator/content-brief";
import type { AiRunner } from "../../../worker/src/types";
import { generateFluxEyecatch } from "../ai/eyecatch";
import { synthesizeArticleAudio } from "../ai/tts";
import type { AppConfig } from "../config";
import { postPreparedArticle } from "../poster/post";
import {
  appendLedger,
  findSavedDraftByHash,
  hashBriefIdentity,
  publicErrorText,
  pruneDiagnostics,
  pruneLedger,
  writeFailureNote,
} from "../retention/ledger";
import type { LedgerStatus } from "../retention/ledger";
import { purgeLegacyContent } from "../retention/purge";

export interface DraftResult {
  id: string;
  title: string;
  draftUrl: string | null;
  exitCode: number;
  status: "dry_run" | "draft_saved" | "post_failed" | "generation_failed" | "duplicate";
  imageAttempts: number;
  audioPath?: string | null;
}

interface DraftDependencies {
  generateFromBrief: typeof generateArticleFromBrief;
  generateEyecatch: typeof generateFluxEyecatch;
  post: typeof postPreparedArticle;
  synthesizeAudio?: typeof synthesizeArticleAudio;
  tempDir: string;
}

const defaultDependencies: DraftDependencies = {
  generateFromBrief: generateArticleFromBrief,
  generateEyecatch: generateFluxEyecatch,
  post: postPreparedArticle,
  synthesizeAudio: synthesizeArticleAudio,
  tempDir: tmpdir(),
};

async function writeTempImage(bytes: Uint8Array, directory: string): Promise<string> {
  const path = join(directory, `eyecatch-${randomUUID()}.jpg`);
  await writeFile(path, bytes, { mode: 0o600 });
  return path;
}

export async function createDraft(
  config: AppConfig,
  brief: ContentBrief,
  ai: AiRunner,
  now = () => new Date(),
  dependencies: DraftDependencies = defaultDependencies,
  identitySalt = "",
): Promise<DraftResult> {
  const generatedAt = now().toISOString();
  const id = ulid();
  const briefHash = hashBriefIdentity(brief.facts.map((fact) => fact.sourceUrl), identitySalt);
  let imagePath: string | null = null;
  let imageAttempts = 0;
  let title = "";
  try {
    await purgeLegacyContent(config.dataDir);
    await pruneLedger(config.dataDir, now());
    await pruneDiagnostics(config.dataDir, now());
    const saved = await findSavedDraftByHash(config.dataDir, briefHash, now());
    if (saved && !config.dryRun) {
      return {
        id,
        title: "",
        draftUrl: saved.draftUrl,
        exitCode: 0,
        status: "duplicate",
        imageAttempts: 0,
      };
    }

    const generated = await dependencies.generateFromBrief(ai, config.llmModel, brief, id, generatedAt);
    const eyecatch = await dependencies.generateEyecatch(ai, config.imageModel, generated.article.imagePrompt);
    imageAttempts = eyecatch.attempts;
    title = generated.article.article.title;
    if (config.dryRun) {
      return { id, title, draftUrl: null, exitCode: 0, status: "dry_run", imageAttempts };
    }

    let audioPath: string | null = null;
    try {
      const synthesize = dependencies.synthesizeAudio ?? synthesizeArticleAudio;
      audioPath = await synthesize(ai, {
        model: config.ttsModel,
        speaker: config.ttsSpeaker,
        outputDir: config.audioOutputDir,
        article: generated.article.article,
        id,
        now: now(),
      });
    } catch (error) {
      console.warn(`Audio generation skipped: ${publicErrorText(error)}`);
    }

    imagePath = await writeTempImage(eyecatch.image.bytes, dependencies.tempDir);
    const posted = await dependencies.post(config, {
      id,
      article: {
        ...generated.article.article,
        bodyMarkdown: generated.noteBodyMarkdown,
      },
      imagePath,
      meta: generated.article.meta,
    });
    const status: LedgerStatus = posted.exitCode === 0 ? "draft_saved" : "post_failed";
    await appendLedger(config.dataDir, {
      urlHash: briefHash,
      draftUrl: posted.draftUrl,
      at: generatedAt,
      status,
    }, now());
    if (posted.exitCode !== 0) await writeFailureNote(config.dataDir, status, new Error(posted.errorText ?? "Post failed"), now());
    return {
      id,
      title,
      draftUrl: posted.draftUrl,
      exitCode: posted.exitCode,
      status,
      imageAttempts,
      audioPath,
    };
  } catch (error) {
    await appendLedger(config.dataDir, {
      urlHash: briefHash,
      draftUrl: null,
      at: generatedAt,
      status: "generation_failed",
    }, now()).catch(() => undefined);
    await writeFailureNote(config.dataDir, "generation_failed", error, now()).catch(() => undefined);
    return { id, title, draftUrl: null, exitCode: 1, status: "generation_failed", imageAttempts };
  } finally {
    if (imagePath) await rm(imagePath, { force: true });
    await pruneDiagnostics(config.dataDir, now()).catch(() => undefined);
  }
}
