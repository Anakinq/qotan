/**
 * Product relationships (Phase 6) — deterministic co-occurrence over order
 * history, normalized from the get_product_relationships RPC.
 */

export interface CoOccurrence {
  productId: string
  productName: string | null
  cooccurrences: number
}

/**
 * Normalize raw RPC rows into canonical CoOccurrence entries, deduplicated
 * and sorted by co-occurrence count descending. Rows are treated as untrusted
 * shapes and silently skipped when malformed.
 */
export function normalizeCoOccurrences(rows: unknown[] | null | undefined): CoOccurrence[] {
  if (!Array.isArray(rows)) return []
  const seen = new Set<string>()
  const result: CoOccurrence[] = []
  for (const rawRow of rows) {
    if (typeof rawRow !== 'object' || rawRow === null) continue
    const row = rawRow as Record<string, unknown>
    if (typeof row.product_id !== 'string') continue
    if (seen.has(row.product_id)) continue
    seen.add(row.product_id)
    const count = Number(row.cooccurrences)
    if (!Number.isFinite(count)) continue
    result.push({
      productId: row.product_id,
      productName: typeof row.product_name === 'string' ? row.product_name : null,
      cooccurrences: count,
    })
  }
  result.sort((a, b) => b.cooccurrences - a.cooccurrences)
  return result
}
