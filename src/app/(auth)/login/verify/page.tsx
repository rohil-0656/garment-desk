import { redirect } from "next/navigation";
import { currentChallenge } from "@/lib/mfa";
import { VerifyForm } from "../../auth-forms";

export const metadata = { title: "Two-step sign-in" };

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  // Only reachable right after a correct password.
  if (!(await currentChallenge())) redirect("/login");
  return (
    <>
      <h1 className="text-2xl font-semibold">One more step</h1>
      <p className="mb-6 mt-1 text-sm text-muted">Your password was right. Enter the code from your authenticator app to finish signing in.</p>
      <VerifyForm next={next} />
    </>
  );
}
