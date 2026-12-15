export interface LocalNotification {
  code: "POST_DRAFT_SAVED" | "ARTICLE_RECEIVED" | "SESSION_EXPIRED" | "SESSION_REAUTH_ATTEMPT" | "SESSION_REAUTH_SUCCEEDED" | "SESSION_REAUTH_FAILED" | "POST_FAILED";
  level: "info" | "critical";
  articleId: string;
  reason: string;
  nextAction: string;
  draftUrl?: string;
}

export function formatNotification(notification: LocalNotification): string {
  return [
    `[${notification.level.toUpperCase()}] ${notification.code}`,
    `Article: ${notification.articleId}`,
    `Reason: ${notification.reason}`,
    notification.draftUrl ? `Draft: ${notification.draftUrl}` : null,
    `Next: ${notification.nextAction}`,
  ].filter(Boolean).join("\n");
}

export async function notify(webhookUrl: string, notification: LocalNotification): Promise<void> {
  if (!webhookUrl) return;
  const text = formatNotification(notification);
  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(webhookUrl.includes("hooks.slack.com") ? { text } : { content: text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.warn(`Notification returned HTTP ${response.status}`);
  } catch (error) {
    console.warn("Notification failed", error);
  }
}
