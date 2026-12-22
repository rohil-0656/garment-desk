import Link from "next/link";
import { BRAND } from "@/lib/format";
import { Logo } from "@/components/ui";

export const metadata = { title: "Privacy and your data" };

const contact = process.env.SECURITY_CONTACT_EMAIL;

/** A plain notice for the people who use this private tool: what is kept, who sees it, how to remove it. */
export default function Privacy() {
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <Logo className="text-lg" />
      <h1 className="mt-8 text-2xl font-semibold">Privacy and your data</h1>
      <p className="mt-2 text-sm text-muted">{BRAND} is a private tool run by one garment business for its own team. It is not offered to the public.</p>

      <div className="mt-8 space-y-6 text-sm leading-6">
        <section>
          <h2 className="text-base font-semibold">What is kept</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>For each team member: name, sign-in email, WhatsApp number if given, and a scrambled (hashed) password. Passwords themselves are never stored.</li>
            <li>Business records: buyers and mills with their contact details, sale orders, mill purchase orders, production lots and WhatsApp messages sent to the business number.</li>
            <li>A record of sign-ins and changes, with the time, the device’s browser and its IP address, so mistakes and misuse can be traced.</li>
          </ul>
        </section>
        <section>
          <h2 className="text-base font-semibold">Who can see it</h2>
          <p className="mt-2">Only signed-in members of the workspace. Owners and managers approve documents; supervisors update the shop floor. Each workspace sees only its own records.</p>
        </section>
        <section>
          <h2 className="text-base font-semibold">Services that process it</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Hosting and database: Vercel and Neon.</li>
            <li>Reading messages and PO photos: an AI provider (Groq, or Anthropic if configured) receives the text or image you submit, and returns the draft. It has no access to anything else.</li>
            <li>WhatsApp messages travel through Meta’s WhatsApp Cloud API.</li>
            <li>When you choose a password, the first five characters of its scrambled form are checked against a public list of leaked passwords. The password never leaves the server.</li>
            <li>If email is switched on, sign-in alerts and password-reset links are sent through an email provider.</li>
          </ul>
        </section>
        <section>
          <h2 className="text-base font-semibold">Cookies</h2>
          <p className="mt-2">Only what the tool needs to work: one sign-in cookie and one that remembers light or dark mode. No advertising or tracking.</p>
        </section>
        <section>
          <h2 className="text-base font-semibold">Seeing, correcting and deleting your data</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Change your name and number in Settings → Your profile.</li>
            <li>The owner can download everything in Settings → Your data, and can delete the whole workspace there.</li>
            <li>Team members can delete their own account in Settings → Your data.</li>
            <li>Sign-in sessions end after 72 hours without use, and at most 30 days. Old security-log entries are removed after a year.</li>
          </ul>
        </section>
        <section>
          <h2 className="text-base font-semibold">Questions or a problem to report</h2>
          <p className="mt-2">
            {contact ? (
              <>Write to <a className="text-link underline" href={`mailto:${contact}`}>{contact}</a>.</>
            ) : (
              <>Speak to the workspace owner.</>
            )}
          </p>
        </section>
      </div>

      <p className="mt-10 text-sm"><Link className="text-link hover:underline" href="/login">Back to sign in</Link></p>
    </div>
  );
}
