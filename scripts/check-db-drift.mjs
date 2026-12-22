// Runs on Vercel after `prisma migrate deploy`: fails the build if the live Postgres database
// does not match prisma/schema.prisma, i.e. someone changed the schema without adding a migration.
// (Better a failed deploy than a live app querying tables or columns that don't exist.)
import { spawnSync } from "node:child_process";

const r = spawnSync(
  "npx",
  [
    "prisma", "migrate", "diff",
    "--from-schema-datasource", "prisma/postgres/schema.prisma",
    "--to-schema-datamodel", "prisma/postgres/schema.prisma",
    "--script", "--exit-code",
  ],
  { encoding: "utf8", shell: process.platform === "win32" },
);

if (r.status === 0) {
  console.log("Database schema matches prisma/schema.prisma.");
  process.exit(0);
}
if (r.status === 2) {
  console.error("\nThe database is missing changes from prisma/schema.prisma. Add a migration:");
  console.error("  node scripts/postgres-schema.mjs");
  console.error("  npx prisma migrate dev --schema prisma/postgres/schema.prisma   (against a Neon dev branch)\n");
  console.error("SQL needed:\n" + r.stdout);
  process.exit(1);
}
console.error(r.stderr || r.stdout);
process.exit(r.status ?? 1);
