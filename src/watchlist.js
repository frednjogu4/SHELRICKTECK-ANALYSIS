/** Validate a read view of stored watchlists without rewriting the original.
 * Empty is a deliberate saved choice; malformed data is never replaced by defaults.
 */
export function readWatchlist(saved, defaults = []) {
  const input = saved == null ? defaults : saved;
  if (!Array.isArray(input)) return { entries: [], error: 'Saved watchlist is malformed. Original storage was preserved; export it before changing the list.' };
  const seen = new Set(), entries = [];
  let invalid = false;
  for (const row of input) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !/^[A-Za-z0-9/._ -]{1,32}$/.test(row.id)
      || typeof row.tv !== 'string' || !/^[A-Za-z0-9_:!./-]{1,80}$/.test(row.tv)) { invalid = true; continue; }
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    entries.push({ id: row.id, n: typeof row.n === 'string' ? row.n.slice(0,120) : row.id, tv: row.tv, live: row.live === true });
  }
  return { entries, error: invalid ? 'Some invalid saved watchlist entries were not rendered. Original storage was preserved; export it before changing the list.' : null };
}
