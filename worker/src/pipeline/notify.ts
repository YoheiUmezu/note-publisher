export interface Notification {
  code: string;
  level: "info" | "warn" | "critical";
  articleId?: string | undefined;
  reason: string;
  nextAction: string;
}

export function formatNotification(notification: Notification): string {
  return [
    `[${notification.level.toUpperCase()}] ${notification.code}`,
    `Article: ${notification.articleId ?? "none"}`,
    `Reason: ${notification.reason}`,
    `Next: ${notification.nextAction}`,
  ].join("\n");
}

export async function notify(env: { NOTIFY_WEBHOOK_URL?: string }, notification: Notification): Promise<void> {
  if (!env.NOTIFY_WEBHOOK_URL) return;
  const text = formatNotification(notification);
  const isSlack = env.NOTIFY_WEBHOOK_URL.includes("hooks.slack.com");
  try {
    const response = await fetch(env.NOTIFY_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(isSlack ? { text } : { content: text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.warn(`Notification returned HTTP ${response.status}`);
  } catch (error) {
    console.warn("Notification failed", error);
  }
}
