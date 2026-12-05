// Shared helpers for the backend integration tests.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";

export const ORIGIN = "http://localhost:5173";

const REQUEST_TIMEOUT_MS = 90_000;
/** Hard limit for one test file (its own process under node --test); override with TEST_FILE_TIMEOUT_MS. */
const FILE_TIMEOUT_MS = Number(process.env.TEST_FILE_TIMEOUT_MS) || 20 * 60_000;

/**
 * Watchdog: if a test file is still running after FILE_TIMEOUT_MS, print
 * sanitised diagnostics (pool counters, never connection details) and end
 * that file's process so a stalled database call cannot hold the suite for
 * hours. Unref'd, so it never keeps a finished file alive.
 */
function startWatchdog() {
  const started = Date.now();
  setTimeout(async () => {
    let stats = "unavailable";
    try {
      stats = JSON.stringify((await import("../src/config/db.js")).poolStats());
    } catch { /* diagnostics only */ }
    console.error(`[watchdog] ${process.argv[1]?.split(/[\/]/).pop()} exceeded ${Math.round((Date.now() - started) / 1000)} s; pool ${stats}. Terminating this test file.`);
    process.exit(1);
  }, FILE_TIMEOUT_MS).unref();
}

export const setBaseUrl = (url) => {
  Client.base = url;
};

/** Minimal cookie-jar HTTP client that behaves like a browser on ORIGIN. */
export class Client {
  static base = "";
  jar = new Map();
  async req(method, path, body, { origin = ORIGIN, headers = {} } = {}) {
    const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(Client.base + path, {
      method,
      headers: {
        ...(origin ? { Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      // A request that never answers fails the test instead of stalling the suite.
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const setCookies = res.headers.getSetCookie();
    for (const raw of setCookies) {
      const [pair] = raw.split(";");
      const idx = pair.indexOf("=");
      const name = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      if (!value || /max-age=0/i.test(raw)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON */ }
    return { status: res.status, body: json, text, headers: res.headers, setCookies };
  }
  get = (p, o) => this.req("GET", p, undefined, o);
  post = (p, b = {}, o) => this.req("POST", p, b, o);
}

function base32Decode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of input.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** RFC 6238 TOTP, as an authenticator app computes it from the otpauth URI. */
export function totpFromUri(uri) {
  const url = new URL(uri);
  const key = base32Decode(url.searchParams.get("secret"));
  const digits = Number(url.searchParams.get("digits") ?? 6);
  const period = Number(url.searchParams.get("period") ?? 30);
  const algorithm = (url.searchParams.get("algorithm") ?? "SHA1").toLowerCase().replace("-", "");
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / period)));
  const h = createHmac(algorithm, key).update(counter).digest();
  const offset = h[h.length - 1] & 15;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

export const wrongCode = (code) => (code === "000000" ? "111111" : "000000");

/**
 * Points the suite at the disposable Neon test branch. Financial records
 * (transactions, journals, postings, receipts) can never be deleted, so
 * integration tests must not run against the main database: they refuse to
 * start unless TEST_DATABASE_URL (backend/src/.env or the environment) names
 * a different database. Reset the branch from its parent in Neon to clear
 * accumulated test records; nothing in the application deletes them.
 *
 * The owner may explicitly allow one run against the configured development
 * database (whose test records then remain) with ALLOW_MAIN_DB_TESTS=true on
 * the command line; it is never read from the .env file.
 */
export function useTestDatabase() {
  const file = parse(readFileSync(new URL("../src/.env", import.meta.url)));
  if (process.env.ALLOW_MAIN_DB_TESTS === "true" && !process.env.TEST_DATABASE_URL && !file.TEST_DATABASE_URL) return;
  const url = process.env.TEST_DATABASE_URL || file.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set: integration tests run only on a disposable Neon test branch (or with ALLOW_MAIN_DB_TESTS=true, explicitly).");
  if (url === file.DATABASE_URL) throw new Error("TEST_DATABASE_URL must name a test branch, not the main DATABASE_URL.");
  process.env.DATABASE_URL = url;
  startWatchdog();
}
