import Link from "next/link";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { Logo } from "@/components/ui";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Already signed in (and the account still exists): go straight to the app.
  if (await getUser()) redirect("/app");
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-page px-4 py-12">
      <div className="panel w-full max-w-sm p-7 sm:max-w-md">
        <Logo className="mb-6 text-lg" />
        {children}
      </div>
      <p className="mt-6 text-xs text-muted">Private. For our team only. <Link href="/privacy" className="underline hover:text-ink">Privacy and your data</Link></p>
    </div>
  );
}
