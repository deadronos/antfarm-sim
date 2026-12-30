import { Chamber } from './types';

/**
 * Look up a chamber by semantic kind (`'queen'`, `'nursery'`, `'granary'`,
 * `'fungus'`, `'compost'`, `'excavated'`), falling back to an optional
 * positional index only when no chamber with that kind exists.
 */
export function findChamberByKind(
  chambers: ReadonlyArray<Chamber>,
  kind: Chamber['kind'],
  fallbackIndex?: number
): Chamber | undefined {
  const found = chambers.find((c) => c.kind === kind);
  if (found) return found;
  if (fallbackIndex !== undefined && fallbackIndex >= 0 && fallbackIndex < chambers.length) {
    return chambers[fallbackIndex];
  }
  return undefined;
}
