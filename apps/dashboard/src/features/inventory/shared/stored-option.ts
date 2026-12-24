export interface LookupOption {
  id: string;
  name: string;
}

/** `options` with `id` in them, so a select never shows its stored value as blank. */
export function withStoredOption(
  options: readonly LookupOption[],
  id: string,
  fallbackName: string,
): readonly LookupOption[] {
  if (id === "" || options.some((option) => option.id === id)) return options;
  return [...options, { id, name: fallbackName }];
}
