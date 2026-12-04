import type { PlatformTemplate, TemplateOverrideRecord } from "@/services";
import { TEMPLATE_LOCALE } from "@/services/modules/notification-templates/notification-templates-constant";
import { templateKey } from "@/services/modules/notification-templates/notification-templates-helper";

/** Whether a row renders the platform default, a live override, or a switched-off override. */
export type TemplateRowState = "default" | "overridden" | "inactive";

/** One platform template and the tenant's `en` override of it, if any. */
export interface TemplateCatalogRow {
  /** `code:channel`: one platform template per pair, one live `en` override per pair (L8). */
  key: string;
  platform: PlatformTemplate;
  override: TemplateOverrideRecord | null;
  state: TemplateRowState;
}

/** A code's rows, grouped for the catalog. */
export interface TemplateCatalogGroup {
  code: string;
  description: string;
  rows: TemplateCatalogRow[];
}

function stateOf(override: TemplateOverrideRecord | null): TemplateRowState {
  if (!override) return "default";
  return override.is_active ? "overridden" : "inactive";
}

/** Joins the defaults with the overrides on `(code, channel)`, grouped by code in the
 * registry's order (code, then channel). */
export function buildCatalogGroups(
  defaults: readonly PlatformTemplate[],
  overrides: readonly TemplateOverrideRecord[],
): TemplateCatalogGroup[] {
  const byKey = new Map(
    overrides
      .filter((override) => override.locale === TEMPLATE_LOCALE)
      .map((override) => [templateKey(override.code, override.channel), override]),
  );
  const groups = new Map<string, TemplateCatalogGroup>();
  for (const platform of defaults) {
    const key = templateKey(platform.code, platform.channel);
    const override = byKey.get(key) ?? null;
    const group = groups.get(platform.code) ?? {
      code: platform.code,
      description: platform.description,
      rows: [],
    };
    group.rows.push({ key, platform, override, state: stateOf(override) });
    groups.set(platform.code, group);
  }
  return [...groups.values()];
}

/** Keeps the rows on `channel` (`""` for any), and only overridden ones when asked. */
export function filterCatalogGroups(
  groups: readonly TemplateCatalogGroup[],
  { channel, overriddenOnly }: { channel: string; overriddenOnly: boolean },
): TemplateCatalogGroup[] {
  return groups
    .map((group) => ({
      ...group,
      rows: group.rows.filter(
        (row) =>
          (channel === "" || row.platform.channel === channel) &&
          (!overriddenOnly || row.override !== null),
      ),
    }))
    .filter((group) => group.rows.length > 0);
}
