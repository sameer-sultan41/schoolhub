import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";
import { BOOK_KEYS, LIBRARY_SETTINGS_KEYS } from "./library-permissions";

/**
 * The one list of Library sections, in tab order: tabs, the `/library` landing and the sidebar's
 * children all derive from it. Each is gated on its read key.
 */
export const LIBRARY_SECTIONS = [
  {
    href: Paths.LIBRARY_CATALOGUE,
    labelKey: "nav.catalogue",
    menuTitle: "Catalogue",
    permission: BOOK_KEYS.view,
  },
  {
    href: Paths.LIBRARY_CATEGORIES,
    labelKey: "nav.categories",
    menuTitle: "Categories",
    permission: BOOK_KEYS.view,
  },
  {
    href: Paths.LIBRARY_SETTINGS,
    labelKey: "nav.settings",
    menuTitle: "Settings",
    permission: LIBRARY_SETTINGS_KEYS.view,
  },
] as const satisfies readonly ModuleSection[];
