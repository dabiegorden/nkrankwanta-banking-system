import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { sql } from "drizzle-orm";
import { config } from "./env.js";
import * as schema from "../models/index.js";

// One shared pool per process. The Neon serverless Pool speaks the Postgres
// wire protocol over TLS-secured WebSockets and supports transactions, which
// Better Auth relies on for atomic password resets and 2FA challenges.
//
// Timeouts (Phase 9F): acquiring a connection and each client-side query are
// bounded, and every transaction sets server-side statement and
// idle-in-transaction limits with set_config(..., true). The Neon pooler
// ignores startup parameters, so a per-transaction setting is the reliable
// way to make PostgreSQL itself cancel a stalled statement.
const { connectTimeoutMs, statementTimeoutMs, idleTransactionTimeoutMs, queryTimeoutMs } = config.database;
export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
  connectionTimeoutMillis: connectTimeoutMs,
  query_timeout: queryTimeoutMs,
});

pool.on("error", (error) => {
  console.error(`[db] Pool error: ${error.code ?? error.name}`);
});

export const db = drizzle({ client: pool, schema });

const baseTransaction = db.transaction.bind(db);
db.transaction = (callback, options) =>
  baseTransaction(async (tx) => {
    await tx.execute(
      sql`select set_config('statement_timeout', ${String(statementTimeoutMs)}, true), set_config('idle_in_transaction_session_timeout', ${String(idleTransactionTimeoutMs)}, true)`,
    );
    return callback(tx);
  }, options);

export async function checkDatabase() {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}

/** Ends the pool, giving up after `timeoutMs` so shutdown can never hang on a stuck client. */
export async function closeDatabase(timeoutMs = 10_000) {
  let timer;
  await Promise.race([
    pool.end(),
    new Promise((resolve) => {
      timer = setTimeout(() => {
        console.error(`[db] Pool did not close within ${timeoutMs} ms (total ${pool.totalCount}, idle ${pool.idleCount}, waiting ${pool.waitingCount}).`);
        resolve();
      }, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
}

/** Sanitised pool counters for diagnostics (no connection details). */
export const poolStats = () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount });
