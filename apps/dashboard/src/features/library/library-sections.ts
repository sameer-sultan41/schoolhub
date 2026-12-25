import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";
import {
  BOOK_KEYS,
  FINE_KEYS,
  FINE_REPORT_KEYS,
  LIBRARY_REPORT_KEYS,
  LIBRARY_SETTINGS_KEYS,
  MEMBER_KEYS,
  STOCK_AUDIT_KEYS,
} from "./library-permissions";

/**
 * The one list of Library sections, in tab order: tabs, the `/library` landing and the sidebar's
 * children all derive from it. Each is gated on its read key; the desk, which lists nothing, on
 * the keys of its two actions, and the reports on either report key. Every role holds
 * `library.issue.view` for its own loans, so the Loans directory is gated on the key that opens
 * everyone's.
 */
export const LIBRARY_SECTIONS = [
  {
    href: Paths.LIBRARY_CATALOGUE,
    labelKey: "nav.catalogue",
    menuTitle: "Catalogue",
    permission: BOOK_KEYS.view,
  },
  {
    href: Paths.LIBRARY_DESK,
    labelKey: "nav.desk",
    menuTitle: "Lending desk",
    permission: [BOOK_KEYS.issue, BOOK_KEYS.return],
  },
  {
    href: Paths.LIBRARY_LOANS,
    labelKey: "nav.loans",
    menuTitle: "Loans",
    permission: MEMBER_KEYS.view,
  },
  {
    href: Paths.LIBRARY_MEMBERS,
    labelKey: "nav.members",
    menuTitle: "Members",
    permission: MEMBER_KEYS.view,
  },
  {
    href: Paths.LIBRARY_FINES,
    labelKey: "nav.fines",
    menuTitle: "Fines",
    permission: FINE_KEYS.view,
  },
  {
    href: Paths.LIBRARY_CATEGORIES,
    labelKey: "nav.categories",
    menuTitle: "Categories",
    permission: BOOK_KEYS.view,
  },
  {
    href: Paths.LIBRARY_STOCK_AUDITS,
    labelKey: "nav.stockAudits",
    menuTitle: "Stock audits",
    permission: STOCK_AUDIT_KEYS.view,
  },
  {
    href: Paths.LIBRARY_REPORTS,
    labelKey: "nav.reports",
    menuTitle: "Reports",
    permission: [LIBRARY_REPORT_KEYS.view, FINE_REPORT_KEYS.view],
  },
  {
    href: Paths.LIBRARY_SETTINGS,
    labelKey: "nav.settings",
    menuTitle: "Settings",
    permission: LIBRARY_SETTINGS_KEYS.view,
  },
] as const satisfies readonly ModuleSection[];
