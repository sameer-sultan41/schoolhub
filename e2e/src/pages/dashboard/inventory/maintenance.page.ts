import type { Locator } from "@playwright/test";
import { BasePage } from "../../base.page";

/** `/inventory/maintenance` — the list — and `/inventory/maintenance/{id}`, one record with its
 * actions and their dialogs. */
export class MaintenancePage extends BasePage {
  readonly path = "/inventory/maintenance";

  /** A row's link to its record, by the asset's tag. */
  recordLink(tag: string): Locator {
    return this.page
      .getByRole("table", { name: "Maintenance", exact: true })
      .getByRole("link", { name: tag, exact: true });
  }

  /** A record's action; the button that confirms it is `confirmButton`. */
  action(name: "Edit" | "Start" | "Complete" | "Post expense" | "Cancel maintenance"): Locator {
    return this.page.getByRole("button", { name, exact: true });
  }

  get confirmDialog(): Locator {
    return this.page.getByRole("alertdialog");
  }

  confirmButton(name: string): Locator {
    return this.confirmDialog.getByRole("button", { name, exact: true });
  }

  completeDialog(tag: string): Locator {
    return this.page.getByRole("dialog", { name: `Complete maintenance of ${tag}`, exact: true });
  }

  expenseCategory(tag: string): Locator {
    return this.completeDialog(tag).getByRole("combobox", {
      name: "Expense category",
      exact: true,
    });
  }

  async chooseExpenseCategory(tag: string, name: string): Promise<void> {
    await this.expenseCategory(tag).click();
    await this.page.getByRole("option", { name, exact: true }).click();
  }
}
