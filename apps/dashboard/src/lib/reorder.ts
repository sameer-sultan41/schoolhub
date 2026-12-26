/** What a drag-to-reorder list needs whatever it holds: the gallery's items, a route's stops. */

/** A pointer drag starts only past this many pixels, so a click on the handle stays a click. */
export const DRAG_ACTIVATION_DISTANCE = 4;

/** `ids` taken in their new order from `items`; an id the list no longer holds is skipped. */
export function inOrder<T extends { id: string }>(items: readonly T[], ids: readonly string[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
}

/** `ids` with the one at `from` moved to `to`. */
export function moveId(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}
