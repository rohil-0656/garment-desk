import "server-only";
import { BRAND } from "./format";

/**
 * Transactional email through Resend's HTTP API (no SDK). Off until RESEND_API_KEY and EMAIL_FROM are set;
 * while it is off, the app falls back to owner-driven password resets.
 */
export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

/** The app's own address, used for every link in an email. Never taken from the request. */
export function siteUrl() {
  return (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Mail = { to: string; subject: string; lines: string[]; link?: { label: string; url: string } };

/** Sends one plain, text-first email. Returns false (and logs without the content) if it could not be sent. */
export async function sendEmail({ to, subject, lines, link }: Mail): Promise<boolean> {
  if (!emailConfigured()) return false;
  const text = [...lines, ...(link ? ["", `${link.label}: ${link.url}`] : []), "", `${BRAND}`].join("\n");
  const html =
    `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#14171f">` +
    lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("") +
    (link ? `<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>` : "") +
    `<p style="color:#5a6172">${escapeHtml(BRAND)}</p></div>`;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error("[email] send failed", res.status);
    return res.ok;
  } catch {
    console.error("[email] send failed (network)");
    return false;
  }
}
