import path from "node:path";
import dotenv from "dotenv";
import { defineConfig } from "drizzle-kit";

dotenv.config({ path: path.resolve("src/.env"), quiet: true });

export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/models/auth.schema.js", "./src/models/audit.schema.js", "./src/models/banking.schema.js", "./src/models/security.schema.js"],
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL },
  // Only manage the application's public schema. The database also contains
  // Neon-managed schemas (e.g. neon_auth) that must never be altered.
  schemaFilter: ["public"],
  strict: true,
  verbose: false,
});
