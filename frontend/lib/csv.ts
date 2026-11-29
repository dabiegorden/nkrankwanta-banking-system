/**
 * CSV export helpers. Values are quoted per RFC 4180 and text that a
 * spreadsheet could evaluate as a formula (=, +, -, @, tab, carriage return)
 * is prefixed with an apostrophe so it is shown as plain text. Plain numbers,
 * including negative amounts, are left as numbers.
 */
export type CsvValue = string | number | null | undefined

const FORMULA_START = /^[=+\-@\t\r]/
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/

export function escapeCsvValue(value: CsvValue): string {
  if (value === null || value === undefined) return ""
  let text = String(value)
  if (typeof value === "string" && FORMULA_START.test(text) && !PLAIN_NUMBER.test(text)) {
    text = `'${text}`
  }
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text
}

export function toCsv(headers: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  return [headers, ...rows].map((row) => row.map(escapeCsvValue).join(",")).join("\r\n")
}

/** Builds a dated file name such as "nkb-demo-transactions-2026-11-28.csv". */
export function csvFileName(subject: string): string {
  const date = new Date()
  const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
  return `nkb-demo-${subject}-${stamp}.csv`
}

/** Triggers a browser download of the CSV text (UTF-8 with BOM for spreadsheet apps). */
export function downloadCsv(fileName: string, csv: string) {
  const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
