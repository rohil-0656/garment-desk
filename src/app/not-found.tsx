import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="mt-2 text-sm text-muted">The page doesn’t exist, or you don’t have access to it.</p>
      <Link href="/app" className="btn mt-6">Go to the dashboard</Link>
    </div>
  );
}
