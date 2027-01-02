import type { ErrorCodeTranslator } from "@/lib/error-message";
import { humanizeSnakeCase } from "@/lib/helpers";

/** A role slug's label. `t` reads `common.roles`; a school's custom role is shown humanised. */
export function roleLabel(t: ErrorCodeTranslator, slug: string): string {
  return t.has(slug) ? t(slug) : humanizeSnakeCase(slug);
}
