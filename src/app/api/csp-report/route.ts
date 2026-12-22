import { NextRequest, NextResponse } from "next/server";
import { rateLimit, requestMeta } from "@/lib/security";

export const dynamic = "force-dynamic";

const clip = (v: unknown) => String(v ?? "").slice(0, 300);

/**
 * Browsers post here when the Content-Security-Policy blocks something.
 * A report usually means a bug in a page, or someone trying to inject a script.
 * Reports are untrusted input: capped in size, rate limited, and only a few fields are logged.
 */
export async function POST(req: NextRequest) {
  const { ip } = await requestMeta();
  const limit = await rateLimit(`csp:${ip}`, 30, 3600);
  if (!limit.ok) return new NextResponse(null, { status: 204 });
  const raw = (await req.text()).slice(0, 8192);
  try {
    const parsed = JSON.parse(raw);
    const r = parsed["csp-report"] ?? (Array.isArray(parsed) ? parsed[0]?.body : parsed) ?? {};
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "csp.violation",
        directive: clip(r["violated-directive"] ?? r.effectiveDirective),
        blocked: clip(r["blocked-uri"] ?? r.blockedURL),
        page: clip(r["document-uri"] ?? r.documentURL),
      }),
    );
  } catch {
    // Not JSON: ignore.
  }
  return new NextResponse(null, { status: 204 });
}
