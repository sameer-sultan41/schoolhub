import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/**
 * Base for the Admissions screens: a table named by its `<caption>`, and Radix `Select`s whose
 * options render in a portal outside any dialog, hence the page-level option lookup.
 */
export abstract class AdmissionsPage extends BasePage {
  protected abstract readonly caption: string;

  get table(): Locator {
    return this.page.getByRole("table", { name: this.caption, exact: true });
  }

  /** Scoped to the table and matched on raw text; each part must be in the row. */
  row(...parts: (string | RegExp)[]): Locator {
    return parts.reduce(
      (rows, part) => rows.filter({ hasText: part }),
      this.table.getByRole("row"),
    );
  }

  /** An option of an open select; exact, so "Lost" never also picks a longer name. */
  option(name: string): Locator {
    return this.page.getByRole("option", { name, exact: true });
  }

  async chooseOption(trigger: Locator, option: string): Promise<void> {
    await trigger.click();
    await this.option(option).click();
  }
}
