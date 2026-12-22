import { NextResponse } from "next/server";
import { siteUrl } from "@/lib/email";

export const dynamic = "force-dynamic";

/** RFC 9116: where to report a security problem. Published only when SECURITY_CONTACT_EMAIL is set. */
export function GET() {
  const contact = process.env.SECURITY_CONTACT_EMAIL;
  if (!contact) return new NextResponse("Not found", { status: 404 });
  const expires = new Date(Date.now() + 365 * 86_400_000).toISOString();
  const body = [`Contact: mailto:${contact}`, `Expires: ${expires}`, "Preferred-Languages: en, hi", `Canonical: ${siteUrl()}/.well-known/security.txt`, `Policy: ${siteUrl()}/privacy`].join("\n");
  return new NextResponse(body + "\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
