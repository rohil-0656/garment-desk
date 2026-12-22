import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Separate throwaway database for live AI tests. */
export default function setup() {
  const file = path.resolve(__dirname, "../../prisma/livetest.db");
  for (const f of [file, `${file}-journal`]) if (fs.existsSync(f)) fs.rmSync(f);
  execSync("npx prisma db push --skip-generate", { env: { ...process.env, DATABASE_URL: "file:./livetest.db" }, stdio: "ignore" });
}
