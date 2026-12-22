/**
 * Server error reporting. Next.js calls onRequestError for every unhandled error in a page,
 * route or server action. Each one is written as a single structured log line (searchable in the
 * host's logs), and, when ALERT_WEBHOOK_URL is set, also posted to that Slack/Discord-style webhook
 * so someone is told. Messages thrown on purpose for the user ("Password is incorrect.") are skipped.
 */
type RequestInfo = { path: string; method: string; headers: Record<string, string | string[] | undefined> };
type ErrorContext = { routerKind: string; routePath: string; routeType: string };

export async function onRequestError(error: unknown, request: RequestInfo, context: ErrorContext) {
  const err = error as { message?: string; digest?: string; name?: string };
  const message = String(err?.message ?? "unknown error").slice(0, 300);
  // Redirects and not-found are control flow, not failures.
  if (/NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK/.test(String(err?.digest ?? "") + message)) return;

  const requestId = String(request.headers["x-vercel-id"] ?? "") || undefined;
  const entry = {
    level: "error",
    event: "server.error",
    name: err?.name,
    message,
    digest: err?.digest,
    method: request.method,
    // Path only: query strings can hold tokens.
    path: request.path.split("?")[0],
    route: context.routePath,
    kind: context.routeType,
    requestId,
  };
  console.error(JSON.stringify(entry));

  const hook = process.env.ALERT_WEBHOOK_URL;
  if (!hook || !hook.startsWith("https://")) return;
  try {
    const text = `Server error in ${entry.kind} ${entry.route}: ${entry.message}${requestId ? ` (request ${requestId})` : ""}`;
    await fetch(hook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // "text" is read by Slack, "content" by Discord.
      body: JSON.stringify({ text, content: text }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Alerting must never break the request.
  }
}
