export interface SelectOption {
  id: string;
  name: string;
}

/** `options`, plus what the record holds now when it is no longer on offer (a vehicle in
 * maintenance, an inactive campus), so the select still says who or what it is. */
export function withCurrentOption(
  options: readonly SelectOption[],
  id: string | null | undefined,
  name: string | null,
): readonly SelectOption[] {
  if (!id || options.some((option) => option.id === id)) return options;
  return [{ id, name: name ?? id }, ...options];
}
