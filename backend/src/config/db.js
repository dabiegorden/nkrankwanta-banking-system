import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { sql } from "drizzle-orm";
import { config } from "./env.js";
import * as schema from "../models/index.js";

// One shared pool per process. The Neon serverless Pool speaks the Postgres
// wire protocol over TLS-secured WebSockets and supports transactions, which
// Better Auth relies on for atomic password resets and 2FA challenges.
export const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });

pool.on("error", (error) => {
  console.error(`[db] Pool error: ${error.code ?? error.name}`);
});

export const db = drizzle({ client: pool, schema });

export async function checkDatabase() {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

export async function closeDatabase() {
  await pool.end();
}
