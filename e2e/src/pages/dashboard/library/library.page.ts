import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * `/library/catalogue`: the title directory, its add dialog, and one title's detail sheet
 * (`?book=<id>`) with its copies. See `apps/dashboard/src/features/library/catalogue/`.
 */
export class LibraryPage extends BasePage {
  readonly path = "/library/catalogue";

  get table(): Locator {
    return this.page.getByRole("table", { name: "Library titles", exact: true });
  }

  /** Matched on raw text; each part must be in the row. */
  row(...parts: string[]): Locator {
    return parts.reduce(
      (rows, part) => rows.filter({ hasText: part }),
      this.table.getByRole("row"),
    );
  }

  get searchBox(): Locator {
    return this.page.getByRole("textbox", { name: "Search", exact: true });
  }

  button(name: string): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  /** A form dialog or the detail sheet, by its title. */
  dialog(name: string): Locator {
    return this.page.getByRole("dialog", { name, exact: true });
  }

  async chooseOption(trigger: Locator, option: string): Promise<void> {
    await trigger.click();
    await this.page.getByRole("option", { name: option, exact: true }).click();
  }

  tab(name: "Catalogue" | "Categories" | "Stock audits" | "Reports" | "Settings"): Locator {
    return this.page
      .getByRole("navigation", { name: "Library sections" })
      .getByRole("link", { name, exact: true });
  }
}
