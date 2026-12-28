// New lanes stay within the range probed on every launch. Before the limit
// was enforced, manual lanes could spill past it. Their names are hashed,
// so also remember overflow slots seen in old drafts and transferred lanes.
export const MAX_SLOT = 32;
const overflow = new Map<string, Set<number>>();
export function rememberSlot(root: string, slot: number) {
  if (!Number.isSafeInteger(slot) || slot < MAX_SLOT) return;
  let slots = overflow.get(root);
  if (!slots) overflow.set(root, (slots = new Set()));
  slots.add(slot);
}
export function validSlot(root: string, slot: number) {
  return (
    Number.isSafeInteger(slot) &&
    slot >= 0 &&
    (slot < MAX_SLOT || !!overflow.get(root)?.has(slot))
  );
}
export function* slots(root: string, present: (slot: number) => boolean) {
  for (let slot = 0; slot < MAX_SLOT; slot++) yield slot;
  // Old lanes could have an empty neighbour. Stop probing after a full
  // window of absent hashes; known slots from drafts are always included.
  let limit = MAX_SLOT * 2;
  for (let slot = MAX_SLOT; slot < limit; slot++) {
    if (!present(slot)) continue;
    rememberSlot(root, slot);
    limit = slot + 1 + MAX_SLOT;
  }
  for (const slot of [...(overflow.get(root) ?? [])].sort((a, b) => a - b))
    yield slot;
}
