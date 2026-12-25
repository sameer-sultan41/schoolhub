import type { Locator } from "@playwright/test";
import { BasePage } from "../base.page";

export type LibrarySectionName =
  "Books on loan" | "Library fines" | "Past loans" | "Search the library";

/**
 * A child's library page (`/portal/{studentId}/library`): books on loan, fines, past loans and the
 * catalogue search. Reached through the shell's tab (`PortalPage.tab`). Names come from
 * `apps/dashboard/messages/en.json` (`portal.library`).
 */
export class PortalLibraryPage extends BasePage {
  readonly path = "/portal";

  section(name: LibrarySectionName): Locator {
    return this.page.getByRole("region", { name, exact: true });
  }

  /** The rows of one section that name `book`. */
  rows(section: LibrarySectionName, book: string): Locator {
    return this.section(section).getByRole("listitem").filter({ hasText: book });
  }

  get searchBox(): Locator {
    return this.page.getByRole("textbox", { name: "Search library books", exact: true });
  }

  /** The way from a posted fine to the child's fees. */
  feesLink(within: Locator): Locator {
    return within.getByRole("link", { name: "View fees", exact: true });
  }
}
