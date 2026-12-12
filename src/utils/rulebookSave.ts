import type { TeamRulebook } from '../types/audit';

/**
 * Decides whether saving a rulebook updates an existing saved rulebook or
 * creates a new one. Saving under the name of a rulebook already in the
 * library updates that rulebook in place instead of minting a duplicate
 * every time; a new name creates a new rulebook. When older duplicates
 * share a name, the currently loaded one wins.
 */
export function resolveRulebookSaveTarget(
  savedRulebooks: TeamRulebook[],
  name: string,
  activeRulebookId: string | null
): { id?: string; isUpdate: boolean } {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return { isUpdate: false };

  const matches = savedRulebooks.filter(
    (rb) => !rb.isBuiltIn && rb.name.trim().toLowerCase() === wanted
  );
  if (matches.length === 0) return { isUpdate: false };

  const active = matches.find((rb) => rb.id === activeRulebookId);
  return { id: (active ?? matches[0]).id, isUpdate: true };
}
