// Reviews that share a position in the order run side by side. Several people on one review are rows with the same kind and
// name; a row with another kind or name at the same position is a different review, which has to be decided as well.

export type Branchable = { sequence?: number; stepType: string; stepLabel?: string | null };

export const branchKey = (s: Branchable) => `${s.sequence ?? 0}|${s.stepType}|${(s.stepLabel ?? "").trim().toLowerCase()}`;

/** The rows of each review together, in the order they're in. */
export function branchesOf<S extends Branchable>(steps: S[]): S[][] {
  const by = new Map<string, S[]>();
  for (const s of steps) by.set(branchKey(s), [...(by.get(branchKey(s)) ?? []), s]);
  return [...by.values()];
}

/** The steps at each position together: one position after another, side by side within one. */
export function inTurn<S extends Branchable>(steps: S[]): S[][] {
  const at = [...new Set(steps.map(s => s.sequence ?? 0))].sort((a, b) => a - b);
  return at.map(n => steps.filter(s => (s.sequence ?? 0) === n));
}

/**
 * Positions counted from 1 with no gaps. Two steps that couldn't be told apart can't run side by side, because one person's
 * answer would count for both, so the second waits its turn.
 */
export function arrange<S extends Branchable>(steps: S[]): (S & { sequence: number })[] {
  let n = 0, was: number | undefined, here = new Set<string>();
  return steps.map(s => {
    const key = branchKey({ ...s, sequence: 0 });
    if (n === 0 || s.sequence !== was || here.has(key)) { n++; here = new Set(); }
    was = s.sequence; here.add(key);
    return { ...s, sequence: n };
  });
}
