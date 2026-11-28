const ghsFormatter = new Intl.NumberFormat("en-GH", {
  style: "currency",
  currency: "GHS",
})

/**
 * Formats an amount held in integer pesewas (minor units) as Ghana cedis.
 * Display only — authoritative amounts must stay in exact minor units.
 */
export function formatGhs(pesewas: number): string {
  return ghsFormatter.format(pesewas / 100)
}
