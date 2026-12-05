/**
 * Server-side CSV export (RFC 4180 quoting), matching frontend/lib/csv.ts.
 * Text a spreadsheet could evaluate as a formula (=, +, -, @, tab, carriage
 * return) is prefixed with an apostrophe; plain numbers, including negative
 * amounts, stay numeric.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

export function escapeCsvValue(value) {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (typeof value === "string" && FORMULA_START.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

export const toCsv = (rows) => rows.map((row) => row.map(escapeCsvValue).join(",")).join("\r\n");

/** Exact decimal text for integer pesewas (no floating point): -12345 -> "-123.45". */
export function pesewasDecimal(pesewas) {
  const value = BigInt(pesewas ?? 0);
  const abs = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}
