import { articleJsonSchema, generatedArticleSchema } from "./schema";
import { buildUserPrompt, SYSTEM_PROMPT } from "./prompt";
import type { AiRunner, GeneratedArticle, Topic } from "../types";

interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

export function extractJson(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/iu);
  const candidate = fenced?.[1]?.trim() ?? raw.trim();
  try {
    return JSON.parse(candidate);
  } catch (error) {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw error;
  }
}

function responseText(response: unknown): string {
  if (typeof response === "string") return response;
  if (typeof response === "object" && response !== null && "response" in response) {
    const value = response.response;
    if (typeof value === "string") return value;
    return JSON.stringify(value);
  }
  return JSON.stringify(response);
}

export async function generateArticle(
  ai: AiRunner,
  model: string,
  topic: Topic,
  id: string,
  generatedAt: string,
  maxRetries = 2,
): Promise<GeneratedArticle> {
  const messages: Message[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildUserPrompt(topic, id, generatedAt) },
  ];
  let lastError = "";

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const response = await ai.run(model, {
      messages,
      response_format: { type: "json_schema", json_schema: articleJsonSchema },
    });
    try {
      const raw = responseText(response);
      const article = generatedArticleSchema.parse(extractJson(raw));
      if (
        article.id !== id ||
        article.generatedAt !== generatedAt ||
        article.meta.topicUrl !== topic.url ||
        article.meta.topicTitle !== topic.title ||
        article.meta.source !== topic.source
      ) {
        throw new Error("id, generatedAt, and meta must exactly match the supplied values");
      }
      return article;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      messages.push(
        { role: "assistant", content: responseText(response) },
        {
          role: "user",
          content: `The JSON failed validation: ${lastError}. Return a corrected complete JSON object only.`,
        },
      );
    }
  }

  throw new Error(`Article generation failed after ${maxRetries + 1} attempts: ${lastError}`);
}
