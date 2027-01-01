/** Case-insensitive multi-term search across any mix of record fields. */
export function matchesSearch(
  values: Array<string | number | null | undefined>,
  query: string,
): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = values
    .filter((value) => value !== null && value !== undefined)
    .map((value) => String(value))
    .join(' ')
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}
