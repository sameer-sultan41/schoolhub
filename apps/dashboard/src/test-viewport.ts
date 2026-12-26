/** Answers one `matchMedia` query against a single simulated viewport width, so a
 * min-width query (`useIsDesktopShell`, 1024px) and a max-width query (`useIsMobile`,
 * 768px) agree on the same "which breakpoint band is this" answer instead of both
 * blindly returning one blanket boolean regardless of which direction they actually
 * ask — the two mean opposite things for the same boolean once both kinds of query
 * exist. Shared by `jest.setup.ts`'s default mock and `setMatchesMobile`.
 *
 * In a file of its own, with no imports: a module `jest.setup.ts` loads is cached before a test
 * file's `jest.mock` runs, so that test would get the real one. */
export function matchesForWidth(query: string, width: number): boolean {
  const min = /\(min-width:\s*([\d.]+)px\)/.exec(query);
  if (min) return width >= Number(min[1]);
  const max = /\(max-width:\s*([\d.]+)px\)/.exec(query);
  if (max) return width <= Number(max[1]);
  return false;
}
