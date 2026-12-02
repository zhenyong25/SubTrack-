// Charts carry at most four series (Total + three parts): past three parts, fold the rest.
export const MAX_SERIES = 4;

// Keep the largest parts and fold the rest into "Other", so a chart never needs a 5th hue.
// Kept parts stay in the caller's order (a stable list such as categories or accounts), so colours
// follow the part, never its rank, and switching range doesn't repaint anything.
export function foldParts<T extends { key: string; label: string; latest: number }>(parts: T[], keep = MAX_SERIES - 1): { kept: T[]; folded: T[] } {
  if (parts.length <= keep) return { kept: parts, folded: [] };
  const ranked = [...parts].sort((a, b) => Math.abs(b.latest) - Math.abs(a.latest));
  const top = new Set(ranked.slice(0, keep - 1).map(part => part.key));
  return { kept: parts.filter(part => top.has(part.key)), folded: parts.filter(part => !top.has(part.key)) };
}
